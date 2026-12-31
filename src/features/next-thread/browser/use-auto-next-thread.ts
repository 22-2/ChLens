import { useCallback, useEffect, useRef, useState } from "react";
import { DEFAULT_CONFIG } from "src/app/config-defaults";
import { log } from "src/app/Log";
import {
  finishMainstreamWatch,
  getMainstreamWatchDeadline,
  hasMainstreamWatchRecord,
  isMainstreamWatchDismissed,
  MAINSTREAM_WATCH_GRACE_PERIOD_MS,
  type MainstreamWatchState,
  readActiveMainstreamWatch,
  releaseMainstreamWatch,
  saveMainstreamWatch,
} from "src/features/next-thread/browser/mainstream-watch-store";
import { isNextThreadSearchTriggered } from "src/features/next-thread/domain/auto-next-thread-trigger";
import {
  type AutoNextThreadMode,
  findGrowingSeriesThread,
  findMainstreamThreadMatch,
  findNextThreadCandidates,
  findNextThreadMatch,
  isAbandonedThread,
  type NextThreadMatch,
  type ThreadSearchCandidate,
} from "src/features/next-thread/domain/next-thread-search";
import { container } from "src/service-container/index";
import type { IThread, IToastService } from "src/service-container/interfaces";
import { useViewSurface } from "src/view/browser/hooks/use-view-surface";
import { getBoardUrlFromThreadUrl } from "src/view/browser/utils/link-routing";

const NEXT_THREAD_SEARCH_FAST_RETRY_MS = 3_000;
const NEXT_THREAD_SEARCH_FAST_DURATION_MS = 30_000;
const NEXT_THREAD_SEARCH_RETRY_MS = 10_000;
const AUTO_NEXT_THREAD_CONFIRMATION_MS = 5_000;
const MAINSTREAM_WATCH_RETRY_MS = 5_000;
/**
 * 実況中に続ける監視の条件。何時間も続くため、板一覧への負荷と、同じくらい伸びているスレの間を
 * 行き来する誤移動を抑える。過疎スレに取り残された場合は、伸びの差が大きいので十分に見分けられる。
 */
const LIVE_WATCH_RETRY_MS = 10_000;
const LIVE_WATCH_MOMENTUM_RATIO = 3;
const LIVE_WATCH_CONFIRMATIONS = 2;
const REQUIRED_CANDIDATE_CONFIRMATIONS: Record<AutoNextThreadMode, number> = {
  balanced: 2,
  aggressive: 1,
};

type AutoNextThreadStatus = "idle" | "searching" | "confirming" | "watching";

export interface PendingAutoNextThreadMove {
  /** 満了後の次スレへの移動か、勢いのある本流スレへの移動か。 */
  kind: "next" | "mainstream";
  sourceThread: Pick<IThread, "title" | "url">;
  candidates: readonly NextThreadMatch[];
  boardUrl: string;
  mode: AutoNextThreadMode;
  deadline: number;
  remainingMilliseconds: number;
  remainingSeconds: number;
  isPaused: boolean;
}

interface UseAutoNextThreadOptions {
  /**
   * 自動更新の追従状態。次スレ待機中は自動更新のONを外すが、探索を続けるため true を渡す。
   * 変更理由: 待機とONを分けて表示する一方で、探索の開始・移動の条件は従来どおり追従状態に従わせる。
   */
  autoRefreshEnabled: boolean;
  featureEnabled: boolean;
  threadUrl: string;
  threadTitle: string;
  responseCount: number;
  responseLimit?: number | null;
  expired: boolean;
  mode: AutoNextThreadMode;
  responseMessages: readonly string[];
  /** 探索開始時からの上限秒数。停止や非表示を挟んでも期限を延ばさない。 */
  searchDurationSeconds?: number;
  /**
   * 自動スクロール閾値より下に居るかどうか。
   * 上の方を読んでいる最中に勝手に次スレへ飛ばすとユーザーの文脈を壊すので、
   * 閾値より下(=追従可能位置)に居るときだけ次スレ移動を行う。
   */
  canAutoScroll: boolean;
  /**
   * このスレのコメントを画面に流しているか。流している間は画面を操作できないため、候補が
   * 決まりしだい移動する。
   * 変更理由: 本流監視は75秒で終わるため、そのあと人が別のスレへ移ると、dat落ちまで取り残された。
   * 実況中は期限を過ぎても監視を続け、過疎スレに入っていても移り直す。
   */
  isLive?: boolean;
  followThread: (thread: Pick<IThread, "title" | "url">) => void;
  /**
   * 利用者がこのスレの自動更新をONにしているか。ONの間は、自分で開いたスレでも本流監視を始める。
   * autoRefreshEnabled はタブの切り替えでも変わるため、監視のやり直しの判断には使えない。
   */
  watchOpenedThread?: boolean;
  /** 探索を継続できず終了したとき、自動更新の停止を通知する。 */
  onSearchExhausted?: () => void;
  toast?: Pick<IToastService, "info">;
}

interface MainstreamSnapshot {
  threads: readonly IThread[];
  observedAt: number;
}

interface NextThreadSearchSession {
  threadUrl: string;
  startedAt: number;
  deadline: number;
  nextRequestAt: number;
  phase: "searching" | "found" | "exhausted";
  request: ReturnType<typeof container.board.getThreads> | null;
  /** 探索を始めたときの板一覧。ここからの増え方で、伸びているスレを見分ける。 */
  baselineThreads: readonly IThread[] | null;
}

function getNextThreadSearchRetryMs(session: NextThreadSearchSession): number {
  // 次スレが立つ直後は見つけやすくするため細かく確認し、その後は板一覧への負荷を抑える。
  return Date.now() - session.startedAt < NEXT_THREAD_SEARCH_FAST_DURATION_MS
    ? NEXT_THREAD_SEARCH_FAST_RETRY_MS
    : NEXT_THREAD_SEARCH_RETRY_MS;
}

export function useAutoNextThread({
  autoRefreshEnabled,
  featureEnabled,
  threadUrl,
  threadTitle,
  responseCount,
  responseLimit,
  expired,
  mode,
  responseMessages,
  searchDurationSeconds = Number(DEFAULT_CONFIG.next_thread_search_duration),
  canAutoScroll,
  isLive = false,
  followThread,
  watchOpenedThread = false,
  onSearchExhausted,
  toast = container.toast,
}: UseAutoNextThreadOptions): {
  status: AutoNextThreadStatus;
  /**
   * 本流の確認中だと利用者へ示すか。自分で開いたスレでは、より勢いのあるスレを見つけるまで示さない。
   */
  isCheckingMainstream: boolean;
  pendingMove: PendingAutoNextThreadMove | null;
  cancelPendingMove: () => void;
  selectPendingCandidate: (candidate: ThreadSearchCandidate) => void;
} {
  const { window: viewWindow, document: viewDocument } = useViewSurface();
  const [initialWatchState] = useState(() => readActiveMainstreamWatch(threadUrl));
  const [status, setStatus] = useState<AutoNextThreadStatus>(
    initialWatchState ? "watching" : "idle",
  );
  const [pendingMove, setPendingMove] = useState<PendingAutoNextThreadMove | null>(null);
  const [watchState, setWatchState] = useState<MainstreamWatchState | null>(initialWatchState);
  const [hasMainstreamCandidate, setHasMainstreamCandidate] = useState(false);
  const lastSearchKeyRef = useRef<string | null>(null);
  const searchSessionRef = useRef<NextThreadSearchSession | null>(null);
  const searchDeadlineTimerRef = useRef<number | null>(null);
  const onSearchExhaustedRef = useRef(onSearchExhausted);
  if (searchSessionRef.current?.threadUrl !== threadUrl) {
    searchSessionRef.current = null;
  }
  const pendingCandidateRef = useRef<{ url: string; count: number } | null>(null);
  const mainstreamPendingCandidateRef = useRef<{ url: string; count: number } | null>(null);
  const mainstreamSnapshotRef = useRef<MainstreamSnapshot | null>(null);
  const responseMessagesRef = useRef(responseMessages);
  const followThreadRef = useRef(followThread);
  // ブラウザのタブ/ウィンドウを裏に回している間は、ユーザーが見ていないところで
  // 勝手にタブを次スレへ差し替えてしまわないよう、可視状態でのみ動かす。
  const [isDocumentVisible, setIsDocumentVisible] = useState(
    () => viewDocument.visibilityState === "visible",
  );

  useEffect(() => {
    followThreadRef.current = followThread;
  }, [followThread]);

  useEffect(() => {
    onSearchExhaustedRef.current = onSearchExhausted;
  }, [onSearchExhausted]);

  useEffect(() => {
    // 読書位置やON/OFFで通信を止めても期限は進め、別スレへの遷移・画面破棄時だけタイマーを解除する。
    return () => {
      if (searchDeadlineTimerRef.current != null) {
        viewWindow.clearTimeout(searchDeadlineTimerRef.current);
        searchDeadlineTimerRef.current = null;
      }
    };
  }, [threadUrl, viewWindow]);

  useEffect(() => {
    responseMessagesRef.current = responseMessages;
  }, [responseMessages]);

  useEffect(() => {
    const handleVisibilityChange = () => {
      const isVisible = viewDocument.visibilityState === "visible";
      setIsDocumentVisible(isVisible);
      setPendingMove((current) => {
        if (current == null || current.isPaused === !isVisible) {
          return current;
        }
        if (!isVisible) {
          const remainingMilliseconds = Math.max(0, current.deadline - Date.now());
          return {
            ...current,
            remainingMilliseconds,
            remainingSeconds: Math.ceil(remainingMilliseconds / 1000),
            isPaused: true,
          };
        }
        return {
          ...current,
          deadline: Date.now() + current.remainingMilliseconds,
          isPaused: false,
        };
      });
    };

    viewDocument.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      viewDocument.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [viewDocument]);

  useEffect(() => {
    // 判定モードの変更で候補を破棄しても、再探索では最初に決めた期限を引き継ぐ。
    if (searchSessionRef.current?.phase === "found") {
      searchSessionRef.current.phase = "searching";
    }
    lastSearchKeyRef.current = null;
    pendingCandidateRef.current = null;
    mainstreamPendingCandidateRef.current = null;
    mainstreamSnapshotRef.current = null;
    setPendingMove(null);
    setStatus((prev) => (prev === "searching" || prev === "confirming" ? "idle" : prev));
  }, [mode, threadUrl]);

  useEffect(() => {
    if (autoRefreshEnabled && featureEnabled) {
      return;
    }

    if (searchSessionRef.current?.phase === "found") {
      searchSessionRef.current.phase = "searching";
    }
    lastSearchKeyRef.current = null;
    pendingCandidateRef.current = null;
    mainstreamPendingCandidateRef.current = null;
    mainstreamSnapshotRef.current = null;
    setWatchState(null);
    setPendingMove(null);
    setStatus("idle");
  }, [autoRefreshEnabled, featureEnabled]);

  useEffect(() => {
    if (!watchOpenedThread || !featureEnabled) releaseMainstreamWatch(threadUrl);
  }, [featureEnabled, threadUrl, watchOpenedThread]);

  useEffect(() => {
    if (watchState == null) {
      return;
    }
    if (threadUrl === watchState.originalThreadUrl || threadUrl === watchState.currentThreadUrl) {
      return;
    }

    mainstreamPendingCandidateRef.current = null;
    mainstreamSnapshotRef.current = null;
    setWatchState(null);
    setStatus("idle");
  }, [threadUrl, watchState]);

  useEffect(() => {
    // 変更理由: 本流監視は自動移動の直後だけだったため、自分で開いたスレが分裂の片割れでも
    // 本流へ移れなかった。自動更新をONにした時点から、同じ長さだけ監視する。
    if (
      !watchOpenedThread ||
      !autoRefreshEnabled ||
      !featureEnabled ||
      watchState != null ||
      pendingMove != null ||
      // 満了後は次スレ探索が受け持つ。
      isNextThreadSearchTriggered(responseCount, expired, responseLimit)
    ) {
      return;
    }

    let next = readActiveMainstreamWatch(threadUrl);
    if (next == null) {
      const isWatched = hasMainstreamWatchRecord(threadUrl);
      // 監視を終えたスレでは、タブを切り替えて戻っただけで監視をやり直さない。実況中だけ続ける。
      if (isWatched && (!isLive || isMainstreamWatchDismissed(threadUrl))) return;
      let boardUrl: string;
      try {
        boardUrl = getBoardUrlFromThreadUrl(threadUrl);
      } catch (error) {
        log("error", "本流監視で板URLを解決できませんでした", { error, threadUrl });
        finishMainstreamWatch(threadUrl, "dismissed");
        return;
      }
      next = {
        origin: isWatched ? "live" : "opened",
        boardUrl,
        originalThreadUrl: threadUrl,
        originalThreadTitle: threadTitle,
        currentThreadUrl: threadUrl,
        startedAt: Date.now(),
      };
      if (next.origin !== "live") saveMainstreamWatch(next);
    }
    setWatchState(next);
    setStatus("watching");
  }, [
    autoRefreshEnabled,
    expired,
    featureEnabled,
    isLive,
    pendingMove,
    responseCount,
    responseLimit,
    threadTitle,
    threadUrl,
    watchOpenedThread,
    watchState,
  ]);

  useEffect(() => {
    if (isLive || watchState?.origin !== "live") return;
    mainstreamPendingCandidateRef.current = null;
    mainstreamSnapshotRef.current = null;
    setWatchState(null);
    setStatus("idle");
  }, [isLive, watchState]);

  const moveToMainstream = useCallback(
    (match: NextThreadMatch, sourceThreadUrl: string) => {
      // 元のスレへ戻った利用者をまた移動させたり、二つのスレを往復させたりしない。
      finishMainstreamWatch(sourceThreadUrl, "dismissed");
      finishMainstreamWatch(match.thread.url, "done");
      mainstreamPendingCandidateRef.current = null;
      mainstreamSnapshotRef.current = null;
      setWatchState(null);
      setStatus("idle");
      setPendingMove(null);
      followThreadRef.current(match.thread);
      toast.info(`本流スレへ移動しました: ${match.thread.title}`);
    },
    [toast],
  );

  const moveToCandidate = useCallback(
    (candidate: NextThreadMatch, pending: PendingAutoNextThreadMove) => {
      if (pending.kind === "mainstream") {
        moveToMainstream(candidate, pending.sourceThread.url);
        return;
      }
      // 慎重モードの廃止後は標準・積極のどちらも、自動移動先へ監視を引き継いで本流候補を確認する。
      // 移動先の画面が初期表示で監視を読み直せるよう、移動より先に監視の状態を保存する。
      mainstreamPendingCandidateRef.current = null;
      mainstreamSnapshotRef.current = null;
      const nextWatchState: MainstreamWatchState = {
        origin: "auto-move",
        boardUrl: pending.boardUrl,
        originalThreadUrl: pending.sourceThread.url,
        originalThreadTitle: pending.sourceThread.title,
        currentThreadUrl: candidate.thread.url,
        startedAt: Date.now(),
      };
      saveMainstreamWatch(nextWatchState);
      setWatchState(nextWatchState);
      setStatus("watching");
      setPendingMove(null);
      followThreadRef.current(candidate.thread);
      toast.info(
        candidate.reason === "mainstream"
          ? `伸びているスレへ移動しました: ${candidate.thread.title}`
          : `次スレへ移動しました: ${candidate.thread.title}`,
      );
    },
    [moveToMainstream, toast],
  );

  const cancelPendingMove = useCallback(() => {
    // キャンセルした満了スレを再検索で即表示しないよう、今回の候補状態だけを破棄する。
    if (pendingMove?.kind === "mainstream") {
      // 自分で選んだスレに留まる意思表示なので、このスレでは以後の本流移動も提案しない。
      finishMainstreamWatch(pendingMove.sourceThread.url, "dismissed");
    }
    setPendingMove(null);
    setStatus("idle");
  }, [pendingMove]);

  const selectPendingCandidate = useCallback(
    (candidate: ThreadSearchCandidate) => {
      if (pendingMove) {
        const confirmedCandidate = pendingMove.candidates.find(
          (pendingCandidate) => pendingCandidate.thread.url === candidate.thread.url,
        );
        if (confirmedCandidate) {
          moveToCandidate(confirmedCandidate, pendingMove);
        }
      }
    },
    [moveToCandidate, pendingMove],
  );

  useEffect(() => {
    // 候補の確認待ち中でも読書位置を優先し、上のレスへ戻った利用者を自動移動させない。
    if (!pendingMove || !autoRefreshEnabled || !featureEnabled || !canAutoScroll) {
      return;
    }

    if (isLive) {
      const firstCandidate = pendingMove.candidates[0];
      if (firstCandidate) {
        moveToCandidate(firstCandidate, pendingMove);
      }
      return;
    }

    if (pendingMove.isPaused || !isDocumentVisible) {
      return;
    }

    const updateCountdown = () => {
      const remainingSeconds = Math.max(0, Math.ceil((pendingMove.deadline - Date.now()) / 1000));
      if (remainingSeconds === 0) {
        // Reactが移動状態を反映する前に次のintervalが発火しても、同じ候補へ繰り返し移動しない。
        viewWindow.clearInterval(timerId);
        const firstCandidate = pendingMove.candidates[0];
        if (firstCandidate) {
          moveToCandidate(firstCandidate, pendingMove);
        }
        return;
      }

      setPendingMove((current) => {
        if (current == null || current.remainingSeconds === remainingSeconds) {
          return current;
        }
        return { ...current, remainingSeconds };
      });
    };

    const timerId = viewWindow.setInterval(updateCountdown, 200);
    return () => viewWindow.clearInterval(timerId);
  }, [
    autoRefreshEnabled,
    canAutoScroll,
    featureEnabled,
    isDocumentVisible,
    moveToCandidate,
    pendingMove,
    isLive,
    viewWindow,
  ]);

  useEffect(() => {
    if (!autoRefreshEnabled || !featureEnabled || !isDocumentVisible || !canAutoScroll) {
      return;
    }
    if (!isNextThreadSearchTriggered(responseCount, expired, responseLimit)) {
      return;
    }

    const searchKey = threadUrl;
    if (lastSearchKeyRef.current === searchKey) {
      return;
    }
    lastSearchKeyRef.current = searchKey;

    // ON/OFFや表示切替でeffectが作り直されても、期限と通信の待ち時間を同じスレに保持する。
    const duration =
      Number.isFinite(searchDurationSeconds) &&
      searchDurationSeconds >= 60 &&
      searchDurationSeconds <= 600
        ? searchDurationSeconds
        : Number(DEFAULT_CONFIG.next_thread_search_duration);
    const session = searchSessionRef.current ?? {
      threadUrl,
      startedAt: Date.now(),
      deadline: Date.now() + duration * 1000,
      nextRequestAt: 0,
      phase: "searching" as const,
      request: null,
      baselineThreads: null,
    };
    searchSessionRef.current = session;
    if (session.phase !== "searching") {
      return;
    }

    let cancelled = false;
    let timerId: number | null = null;
    let resolveDelay: (() => void) | null = null;

    setWatchState(null);
    mainstreamPendingCandidateRef.current = null;
    mainstreamSnapshotRef.current = null;
    setStatus("searching");

    const delay = (ms: number) =>
      new Promise<void>((resolve) => {
        resolveDelay = resolve;
        timerId = viewWindow.setTimeout(() => {
          timerId = null;
          resolveDelay = null;
          resolve();
        }, ms);
      });

    const finishSearch = () => {
      if (searchSessionRef.current !== session || session.phase !== "searching") {
        return;
      }
      session.phase = "exhausted";
      cancelled = true;
      if (timerId != null) viewWindow.clearTimeout(timerId);
      if (searchDeadlineTimerRef.current != null) {
        viewWindow.clearTimeout(searchDeadlineTimerRef.current);
        searchDeadlineTimerRef.current = null;
      }
      resolveDelay?.();
      pendingCandidateRef.current = null;
      setStatus("idle");
      onSearchExhaustedRef.current?.();
    };

    // subjectの応答が遅くても期限でON表示を解除し、期限後に返る候補では移動しない。
    if (Date.now() >= session.deadline) {
      finishSearch();
      return;
    }
    if (searchDeadlineTimerRef.current == null) {
      searchDeadlineTimerRef.current = viewWindow.setTimeout(
        finishSearch,
        session.deadline - Date.now(),
      );
    }

    const searchNextThread = async () => {
      // oxlint-disable-next-line no-useless-assignment
      let boardUrl = "";
      try {
        boardUrl = getBoardUrlFromThreadUrl(threadUrl);
      } catch (error) {
        log("error", "自動次スレ検索で板URLを解決できませんでした", {
          error,
          threadUrl,
        });
        finishSearch();
        return;
      }

      // 満了直後は3秒間隔で見つけやすくし、30秒後は10秒間隔にして期限までの取得負荷を抑える。
      while (!cancelled && session.phase === "searching") {
        if (Date.now() >= session.deadline) {
          finishSearch();
          return;
        }
        if (session.request == null && Date.now() < session.nextRequestAt) {
          await delay(Math.min(session.nextRequestAt, session.deadline) - Date.now());
          continue;
        }
        try {
          // 開始連打で待機中のリクエストを重ねず、初期・通常それぞれの間隔を守る。
          session.nextRequestAt = Date.now() + getNextThreadSearchRetryMs(session);
          const request = session.request ?? container.board.getThreads(boardUrl);
          session.request = request;
          const result = await request.finally(() => {
            if (session.request === request) {
              session.request = null;
              session.nextRequestAt = Date.now() + getNextThreadSearchRetryMs(session);
            }
          });
          // 取得中にタブが切り替わったり探索条件が無効になった場合は、
          // 古い subject.txt の結果で別スレへ遷移させない。
          if (cancelled || session.phase !== "searching") {
            return;
          }
          if (Date.now() >= session.deadline) {
            finishSearch();
            return;
          }
          session.baselineThreads ??= result.threads;
          const nextThread = findNextThreadMatch(
            result.threads,
            { title: threadTitle, url: threadUrl },
            { mode, responseLimit, responseMessages: responseMessagesRef.current },
          );
          const isNextAbandoned =
            nextThread != null &&
            !nextThread.reasons?.includes("explicit-link") &&
            isAbandonedThread(nextThread.thread, Date.now());
          // 次の番号がまだないか放置されているなら、人が移った先とみなせる、伸びている同じ実況の
          // スレを優先する。
          const growingThread =
            nextThread == null || isNextAbandoned
              ? findGrowingSeriesThread(
                  result.threads,
                  { title: threadTitle, url: threadUrl },
                  { baselineThreads: session.baselineThreads, responseLimit },
                )
              : null;
          const match = growingThread ?? nextThread;

          if (match) {
            const previousPending = pendingCandidateRef.current;
            const confirmationCount =
              previousPending?.url === match.thread.url ? previousPending.count + 1 : 1;
            pendingCandidateRef.current = {
              url: match.thread.url,
              count: confirmationCount,
            };
            // 伸びているスレは探索の間の増え方を見て選んでいるため、確認を重ねない。
            const isConfirmed =
              match.reasons?.includes("explicit-link") || match.reason === "mainstream";
            // 放置されたスレへは、伸びているスレがないと2回の取得で確かめてから移る。
            const unconfirmedCount = isNextAbandoned ? 2 : REQUIRED_CANDIDATE_CONFIRMATIONS[mode];
            const requiredConfirmations = isConfirmed ? 1 : unconfirmedCount;

            if (confirmationCount >= requiredConfirmations) {
              session.phase = "found";
              if (searchDeadlineTimerRef.current != null) {
                viewWindow.clearTimeout(searchDeadlineTimerRef.current);
                searchDeadlineTimerRef.current = null;
              }
              const alternatives = findNextThreadCandidates(
                result.threads,
                { title: threadTitle, url: threadUrl },
                { mode, responseLimit, responseMessages: responseMessagesRef.current },
              ).filter((candidate) => candidate.thread.url !== match.thread.url);
              // 判定を通過した候補を先頭に固定し、手動検索と同じレス数・一致度を複数表示する。
              const candidates = [match, ...alternatives];
              const pending: PendingAutoNextThreadMove = {
                kind: "next",
                sourceThread: { title: threadTitle, url: threadUrl },
                candidates,
                boardUrl,
                mode,
                deadline: Date.now() + AUTO_NEXT_THREAD_CONFIRMATION_MS,
                remainingMilliseconds: AUTO_NEXT_THREAD_CONFIRMATION_MS,
                remainingSeconds: AUTO_NEXT_THREAD_CONFIRMATION_MS / 1000,
                isPaused: false,
              };

              if (isLive) {
                moveToCandidate(match, pending);
              } else {
                setPendingMove(pending);
                setStatus("confirming");
              }
              return;
            }
          } else {
            pendingCandidateRef.current = null;
          }
        } catch (error) {
          // subject.txtが揺れても探索自体は継続するが、原因を追えるよう詳細を残す。
          log("error", "自動次スレ検索の板一覧取得に失敗しました", {
            boardUrl,
            error,
            threadUrl,
          });
        }

        if (cancelled || session.phase !== "searching") {
          return;
        }
        await delay(Math.min(session.nextRequestAt - Date.now(), session.deadline - Date.now()));
      }
    };

    void searchNextThread();

    return () => {
      cancelled = true;
      // 変更理由: 検索中にタブが非表示になったり読書位置がしきい線より上へ
      // 移動した場合、再開後に同じ満了スレをもう一度探索できるようにする。
      if (lastSearchKeyRef.current === searchKey) {
        lastSearchKeyRef.current = null;
      }
      if (timerId != null) {
        viewWindow.clearTimeout(timerId);
      }
      resolveDelay?.();
    };
  }, [
    autoRefreshEnabled,
    canAutoScroll,
    featureEnabled,
    expired,
    isDocumentVisible,
    mode,
    moveToCandidate,
    searchDurationSeconds,
    responseCount,
    responseLimit,
    threadTitle,
    threadUrl,
    isLive,
    viewWindow,
  ]);

  useEffect(() => {
    if (watchState == null || threadUrl !== watchState.currentThreadUrl) return;
    if (watchState.origin === "live") return;

    // 変更理由: 以前は板一覧の取得が返ってから期限を調べていたため、アクセス制限などで
    // 取得が待たされると、期限を過ぎても監視と表示が残った。取得の状況によらず期限で終える。
    const timerId = viewWindow.setTimeout(
      () => {
        finishMainstreamWatch(threadUrl, "done");
        mainstreamPendingCandidateRef.current = null;
        mainstreamSnapshotRef.current = null;
        setWatchState(null);
        setStatus("idle");
      },
      Math.max(0, getMainstreamWatchDeadline(watchState) - Date.now()),
    );
    return () => viewWindow.clearTimeout(timerId);
  }, [threadUrl, viewWindow, watchState]);

  useEffect(() => {
    if (
      watchState == null ||
      !autoRefreshEnabled ||
      !featureEnabled ||
      !isDocumentVisible ||
      !canAutoScroll ||
      threadUrl !== watchState.currentThreadUrl
    ) {
      return;
    }

    let cancelled = false;
    let timerId: number | null = null;

    const delay = (ms: number) =>
      new Promise<void>((resolve) => {
        timerId = viewWindow.setTimeout(() => {
          timerId = null;
          resolve();
        }, ms);
      });

    const watchMainstreamThread = async () => {
      const isLiveWatch = watchState.origin === "live";
      const deadline = isLiveWatch ? Infinity : getMainstreamWatchDeadline(watchState);
      const retryMs = isLiveWatch ? LIVE_WATCH_RETRY_MS : MAINSTREAM_WATCH_RETRY_MS;
      const requiredConfirmations = isLiveWatch
        ? LIVE_WATCH_CONFIRMATIONS
        : REQUIRED_CANDIDATE_CONFIRMATIONS[mode];

      while (!cancelled && Date.now() < deadline) {
        const now = Date.now();
        if (now < watchState.startedAt + MAINSTREAM_WATCH_GRACE_PERIOD_MS) {
          await delay(retryMs);
          continue;
        }

        try {
          const result = await container.board.getThreads(watchState.boardUrl);
          // 取得中に次スレ監視が解除された場合は、古い板一覧を使わず終了する。
          if (cancelled) {
            return;
          }
          const previousSnapshot = mainstreamSnapshotRef.current;
          mainstreamSnapshotRef.current = {
            threads: result.threads,
            observedAt: now,
          };

          // 初回取得は基準値として保存し、レス増加量を比較できる次回から判定する。
          if (previousSnapshot == null) {
            await delay(retryMs);
            continue;
          }

          // 開いた直後のページ名は未取得のことがあるため、自分で開いたスレは板一覧の題名で比べる。
          const originalThreadTitle =
            (watchState.origin === "auto-move"
              ? null
              : result.threads.find((thread) => thread.url === threadUrl)?.title) ??
            watchState.originalThreadTitle;
          const match = findMainstreamThreadMatch(result.threads, {
            responseLimit,
            originalThreadUrl: watchState.originalThreadUrl,
            originalThreadTitle,
            currentThreadUrl: threadUrl,
            allowOlderSplit: watchState.origin !== "auto-move",
            momentumRatio: isLiveWatch ? LIVE_WATCH_MOMENTUM_RATIO : undefined,
            mode,
            previousThreads: previousSnapshot.threads,
            previousObservedAt: previousSnapshot.observedAt,
            now,
          });

          if (match) {
            const previousPending = mainstreamPendingCandidateRef.current;
            const confirmationCount =
              previousPending?.url === match.thread.url ? previousPending.count + 1 : 1;
            mainstreamPendingCandidateRef.current = {
              url: match.thread.url,
              count: confirmationCount,
            };

            if (confirmationCount >= requiredConfirmations) {
              // 自動移動の続きと、画面を操作できない実況中は、これまでどおり確認を待たない。
              if (watchState.origin === "auto-move" || isLive) {
                moveToMainstream(match, threadUrl);
                return;
              }
              // 自分で開いたスレから急に離れないよう、次スレと同じ確認を挟む。
              mainstreamPendingCandidateRef.current = null;
              mainstreamSnapshotRef.current = null;
              setWatchState(null);
              setPendingMove({
                kind: "mainstream",
                sourceThread: { title: originalThreadTitle, url: threadUrl },
                candidates: [match],
                boardUrl: watchState.boardUrl,
                mode,
                deadline: Date.now() + AUTO_NEXT_THREAD_CONFIRMATION_MS,
                remainingMilliseconds: AUTO_NEXT_THREAD_CONFIRMATION_MS,
                remainingSeconds: AUTO_NEXT_THREAD_CONFIRMATION_MS / 1000,
                isPaused: false,
              });
              setStatus("confirming");
              return;
            }
            setHasMainstreamCandidate(true);
          } else {
            mainstreamPendingCandidateRef.current = null;
            setHasMainstreamCandidate(false);
          }
        } catch (error) {
          // 本流監視は補助機能なので再試行しつつ、原因を追えるよう詳細を残す。
          log("error", "自動次スレ検索の本流監視に失敗しました", {
            boardUrl: watchState.boardUrl,
            error,
            threadUrl,
          });
        }

        if (cancelled) {
          return;
        }
        await delay(retryMs);
      }
    };

    void watchMainstreamThread();

    return () => {
      cancelled = true;
      setHasMainstreamCandidate(false);
      if (timerId != null) {
        viewWindow.clearTimeout(timerId);
      }
    };
  }, [
    autoRefreshEnabled,
    canAutoScroll,
    featureEnabled,
    isDocumentVisible,
    mode,
    moveToMainstream,
    responseLimit,
    isLive,
    threadUrl,
    viewWindow,
    watchState,
  ]);

  // 変更理由: 自分で開いたスレの監視は、自動更新をONにするたびに裏で始まる。そのまま示すと、
  // 落ちても満了してもいないスレで次スレを探しているように見えた。
  const isCheckingMainstream =
    watchState != null &&
    threadUrl === watchState.currentThreadUrl &&
    (watchState.origin === "auto-move" || hasMainstreamCandidate);

  return { status, isCheckingMainstream, pendingMove, cancelPendingMove, selectPendingCandidate };
}
