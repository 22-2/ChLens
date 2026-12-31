import { createLogger } from "src/app/logger";
import {
  mapWithConcurrency,
  MAX_CONCURRENT_BATCH_REQUESTS,
} from "src/core/util/map-with-concurrency";
import { isThreadFull } from "src/features/next-thread/domain/auto-next-thread-trigger";
import {
  calculateThreadMomentum,
  calculateTitleSimilarity,
  extractThreadSequenceNumber,
} from "src/features/next-thread/domain/next-thread-search";
import type { IBoardResult, IRes, IThread, IThreadDetail } from "src/service-container/interfaces";
import { getBoardUrlFromThreadUrl } from "src/view/browser/utils/link-routing";

const logger = createLogger("comment-overlay");

const CANDIDATE_MIN_SIMILARITY = 0.3;
export const CANDIDATE_POLL_INTERVAL_MS = 10_000;
/** スレの画面が本流を探す時間と同じだけ、候補の新着も流す。 */
const CANDIDATE_FETCH_DURATION_MS = 75_000;
const INITIAL_CANDIDATE_COMMENT_COUNT = 5;
// 変更理由: 人気番組では同名スレが何本も立ち、全部を毎周期取得すると掲示板のアクセス制限に
// かかって書き込みまで拒否される。本流になり得る勢いのあるスレだけに絞る。
const MAX_FETCHED_CANDIDATES = 3;

export interface CommentOverlayMultiThreadSource {
  getThreads(boardUrl: string): Promise<IBoardResult>;
  getThread(threadUrl: string): Promise<IThreadDetail>;
  getResponseLimit?(threadUrl: string): Promise<number | null>;
  /** 掲示板からアクセスを制限されている間は true。補助の取得を休み、書き込みと本文の取得を優先する。 */
  isRateLimited?(url: string): boolean;
}

export interface CommentOverlayMultiThreadSessionOptions {
  threadUrl: string;
  threadTitle?: string;
  source: CommentOverlayMultiThreadSource;
  onBatch: (sourceThreadUrl: string, responses: readonly IRes[]) => void;
  onFinished: () => void;
}

interface CandidateState {
  thread: IThread;
  initialized: boolean;
  lastResponseNumber: number;
}

/**
 * 現在スレと同じ番組の候補を、EdgeLiveViewerと同じ最低類似度で列挙する。
 * board取得は同じ板URLに限定されるが、ここでもスレURLを比較して別板混入を防ぐ。
 */
export function findCommentOverlayCandidateThreads(
  threads: readonly IThread[],
  currentThread: Pick<IThread, "url" | "title">,
  responseLimit: number | null = null,
): readonly IThread[] {
  const currentSequence = extractThreadSequenceNumber(currentThread.title);
  const currentIsMarked = currentThread.title.trimStart().startsWith("●");

  return threads
    .filter((thread) => {
      if (thread.url === currentThread.url || isThreadFull(thread.resCount, responseLimit)) {
        return false;
      }
      const currentBoardUrl = getBoardUrlFromThreadUrl(currentThread.url);
      const candidateBoardUrl = getBoardUrlFromThreadUrl(thread.url);
      if (
        currentBoardUrl !== currentThread.url &&
        candidateBoardUrl !== thread.url &&
        currentBoardUrl !== candidateBoardUrl
      ) {
        return false;
      }

      const similarity = calculateTitleSimilarity(
        stripSequenceDecoration(currentThread.title),
        stripSequenceDecoration(thread.title),
      );
      if (similarity < CANDIDATE_MIN_SIMILARITY) return false;

      // ●付きスレは同じ印の系列だけを候補にする。別番組の●スレまで
      // Overlayへ混ぜないため、EdgeLiveViewerの候補判定と同じ境界を置く。
      if (currentIsMarked && !thread.title.trimStart().startsWith("●")) return false;

      // 数字だけが違う同名スレは対象にする一方、明示的な連番が大きく離れた
      // 古いスレまで実況へ混ぜない。EdgeLiveViewerの次スレ候補と同じく、
      // 現在番号の近傍（分裂した同番号を含む）だけを取得対象にする。
      const candidateSequence = extractThreadSequenceNumber(thread.title);
      if (currentSequence.hasNumber !== candidateSequence.hasNumber) {
        // 片方だけに数字がある場合は、日付や番組内の別番号をスレ番号と
        // 誤認しやすい。現在スレに番号があるときは番号なし候補を除外し、
        // 番号がないときだけPart.1/2相当の初期候補を許可する。
        return !currentSequence.hasNumber && candidateSequence.value <= 2;
      }
      if (
        currentSequence.hasNumber &&
        candidateSequence.hasNumber &&
        Math.abs(candidateSequence.value - currentSequence.value) > 1
      ) {
        return false;
      }
      return true;
    })
    .sort((left, right) => {
      const similarityDifference =
        calculateTitleSimilarity(
          stripSequenceDecoration(currentThread.title),
          stripSequenceDecoration(right.title),
        ) -
        calculateTitleSimilarity(
          stripSequenceDecoration(currentThread.title),
          stripSequenceDecoration(left.title),
        );
      if (similarityDifference !== 0) return similarityDifference;
      if (right.resCount !== left.resCount) return right.resCount - left.resCount;
      return right.createdAt - left.createdAt;
    });
}

/** 候補のうち、実際にdatを取得する勢いの上位だけを選ぶ。 */
export function selectCandidatesToFetch(
  candidates: readonly IThread[],
  now: number = Date.now(),
): readonly IThread[] {
  return candidates
    .map((thread) => ({ thread, momentum: calculateThreadMomentum(thread, now) }))
    .sort((left, right) => right.momentum - left.momentum)
    .slice(0, MAX_FETCHED_CANDIDATES)
    .map(({ thread }) => thread);
}

function stripSequenceDecoration(title: string): string {
  return title
    .replace(/^\s*●\s*/, "")
    .replace(/(?:★\d+|Part\.?\s*\d+)\s*$/i, "")
    .trim();
}

/**
 * 分裂した候補スレのdatを、本流が決まるまでの間だけ並行取得するセッション。
 * ブラウザのThreadPageを増やさず、コメントOverlayの取得責務に閉じ込める。
 *
 * 変更理由: 以前はここでも本流を判定し、Overlayだけを別のスレへ切り替えていた。画面に見えている
 * スレと流れるコメントが別々になるため、本流への移動はスレの画面に任せ、ここでは決めない。
 */
export class CommentOverlayMultiThreadSession {
  private readonly boardUrl: string;
  private readonly startedAt = Date.now();
  private readonly candidateStates = new Map<string, CandidateState>();
  private targetTitle: string;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private running = false;
  private finished = false;
  private resting = false;

  constructor(private readonly options: CommentOverlayMultiThreadSessionOptions) {
    this.boardUrl = getBoardUrlFromThreadUrl(options.threadUrl);
    this.targetTitle = options.threadTitle?.trim() ?? "";
  }

  start(): void {
    if (this.running || this.finished) return;
    this.running = true;
    void this.tick();
  }

  stop(): void {
    if (!this.running) return;
    this.running = false;
    this.clearTimer();
    this.finish();
  }

  private async tick(): Promise<void> {
    if (!this.running || this.finished) return;

    if (Date.now() - this.startedAt >= CANDIDATE_FETCH_DURATION_MS) {
      this.finish();
      return;
    }
    if (this.isResting()) {
      this.scheduleNextTick();
      return;
    }

    try {
      const [result, responseLimit] = await Promise.all([
        this.options.source.getThreads(this.boardUrl),
        this.options.source.getResponseLimit?.(this.options.threadUrl) ?? Promise.resolve(null),
      ]);
      if (!this.running) return;

      const currentThread = result.threads.find((thread) => thread.url === this.options.threadUrl);
      if (currentThread && !this.targetTitle) this.targetTitle = currentThread.title;

      const currentForCandidates: Pick<IThread, "url" | "title"> = {
        url: this.options.threadUrl,
        title: this.targetTitle || currentThread?.title || "",
      };
      const candidates = this.targetTitle
        ? selectCandidatesToFetch(
            findCommentOverlayCandidateThreads(result.threads, currentForCandidates, responseLimit),
          )
        : [];

      // 上位から外れたスレの状態は残し、戻ってきたときに続きのレスから流す。
      const states = candidates.map((thread) => {
        const state = this.candidateStates.get(thread.url) ?? {
          thread,
          initialized: false,
          lastResponseNumber: 0,
        };
        state.thread = thread;
        this.candidateStates.set(thread.url, state);
        return state;
      });

      await mapWithConcurrency(states, MAX_CONCURRENT_BATCH_REQUESTS, (state) =>
        this.fetchCandidate(state),
      );
    } catch (error: unknown) {
      // 候補取得は補助機能のためOverlay自体を止めず、次の周期で再試行する。
      // エラー内容は原因追跡できるよう必ずログへ残す。
      logger.error("コメントOverlayの候補スレ取得に失敗しました:", error);
    }

    if (this.running) this.scheduleNextTick();
  }

  private async fetchCandidate(state: CandidateState): Promise<void> {
    if (!this.running || this.finished || this.isResting()) return;

    try {
      const result = await this.options.source.getThread(state.thread.url);
      if (!this.running || this.finished) return;

      const responses = [...result.res].sort((left, right) => left.num - right.num);
      const latestResponseNumber = responses.reduce(
        (latest, response) =>
          Math.max(latest, Number.isFinite(response.num) ? response.num : latest),
        state.lastResponseNumber,
      );
      const additions = state.initialized
        ? responses.filter((response) => response.num > state.lastResponseNumber)
        : responses.slice(-INITIAL_CANDIDATE_COMMENT_COUNT);
      state.initialized = true;
      state.lastResponseNumber = latestResponseNumber;
      if (additions.length > 0) this.options.onBatch(state.thread.url, additions);
    } catch (error: unknown) {
      logger.error(`コメントOverlayの候補スレ取得に失敗しました: ${state.thread.url}`, error);
    }
  }

  private isResting(): boolean {
    const resting = this.options.source.isRateLimited?.(this.boardUrl) ?? false;
    if (resting && !this.resting) {
      logger.warn("アクセス制限中のため、候補スレの取得を休みます");
    }
    this.resting = resting;
    return resting;
  }

  private finish(): void {
    if (this.finished) return;
    this.finished = true;
    this.running = false;
    this.clearTimer();
    this.options.onFinished();
  }

  private scheduleNextTick(): void {
    if (!this.running || this.finished || this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.tick();
    }, CANDIDATE_POLL_INTERVAL_MS);
  }

  private clearTimer(): void {
    if (!this.timer) return;
    clearTimeout(this.timer);
    this.timer = null;
  }
}
