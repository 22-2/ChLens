import { recordDebugEvent } from "src/app/debug/debug-log";
import { createLogger } from "src/app/logger";
import { extractUrlsFromMessage, toViewerImageUrl } from "src/core/util/url-media";
import type { IRes } from "src/service-container/interfaces";
import { parseResTimestamp } from "src/view/browser/utils/res-timestamp";

import type { CommentOverlaySettings } from "../domain";
import {
  collectNewCommentBatch,
  type CommentCandidate,
  type CommentOverlayEvent,
  type CommentOverlayState,
  type CommentResponse,
  createIdleCommentOverlayState,
  DEFAULT_COMMENT_OVERLAY_SETTINGS,
  latestResponseNumber,
  normalizeCommentOverlaySettings,
  projectCommentResponse,
  startCommentOverlay,
  stopCommentOverlay,
} from "../domain";
import type { CommentOverlayEventBus } from "../domain/events";
import type { CommentOverlayWindowPlatform } from "../platform/types";
import {
  CANDIDATE_POLL_INTERVAL_MS,
  CommentOverlayMultiThreadSession,
  type CommentOverlayMultiThreadSource,
} from "./multi-thread-session";

const logger = createLogger("comment-overlay");

const MAX_RESPONSE_SNAPSHOT_COUNT = 8;
const MAX_RESPONSES_PER_SNAPSHOT = 2_000;

function extractCommentImageUrls(message: string): readonly string[] {
  return extractUrlsFromMessage(message).filter((url) => toViewerImageUrl(url) != null);
}

/** いま画面で見えているスレと、どこかのタブで開いているスレ。 */
export interface ThreadScreen {
  visibleThreadUrls: ReadonlySet<string>;
  openThreadUrls: ReadonlySet<string>;
}

export interface CommentOverlayControllerSnapshot {
  state: CommentOverlayState;
  /** 実況しているスレが画面に見えていないため、コメントを流していないか。 */
  isPaused: boolean;
  /** 自動スレ移動の移動先。レスを取得し終えて実況を引き継ぐまでの間だけ入る。 */
  handoffThreadUrl: string | null;
  visible: boolean;
  error: string | null;
}

export interface CommentOverlayControllerDependencies {
  eventBus: CommentOverlayEventBus;
  platform: CommentOverlayWindowPlatform;
  getSettings?: () => CommentOverlaySettings;
  subscribeSettings?: (listener: () => void) => () => void;
  /** 複数スレ実況時だけ使う、板一覧・候補datの取得境界。 */
  multiThreadSource?: CommentOverlayMultiThreadSource;
}

function toCommentResponse(
  response: IRes,
  ownResponseNumbers?: ReadonlySet<number>,
): CommentResponse {
  const imageUrls = extractCommentImageUrls(response.message);
  return {
    num: response.num,
    name: response.name,
    message: response.message,
    ...(response.isAA ? { isAA: true } : {}),
    ...(response.date ? { date: response.date } : {}),
    ...(response.id ? { id: response.id } : {}),
    ...(response.ng != null ? { ng: response.ng } : {}),
    ...(response.class ? { class: response.class } : {}),
    ...(imageUrls.length > 0 ? { imageUrls } : {}),
    ...(ownResponseNumbers?.has(response.num) ? { isOwn: true } : {}),
  };
}

function createResetEvent(
  threadUrl: string,
  responses: readonly IRes[],
  settings: CommentOverlaySettings,
  preserveVisibleComments = false,
  ownResponseNumbers?: ReadonlySet<number>,
): CommentOverlayEvent {
  const latest = latestResponseNumber(
    responses.map((response) => toCommentResponse(response, ownResponseNumbers)),
  );
  return {
    version: 1,
    type: "reset",
    settings,
    batch: {
      threadUrl,
      comments: [],
      latestResponseNumber: latest,
    },
    ...(preserveVisibleComments ? { preserveVisibleComments: true } : {}),
  };
}

/**
 * ThreadPageとOverlayの間に置く、実況対象と差分送信だけを担当するcontroller。
 * 取得・NG判定・描画は既存の各層へ残し、同じレスを別経路で二重取得しない境界にする。
 */
export class CommentOverlayController {
  private readonly eventBus: CommentOverlayEventBus;

  private readonly platform: CommentOverlayWindowPlatform;

  private readonly getSettings: () => CommentOverlaySettings;

  private readonly subscribeSettings: ((listener: () => void) => () => void) | null;

  private readonly multiThreadSource: CommentOverlayMultiThreadSource | null;

  private readonly listeners = new Set<() => void>();

  private readonly responseSnapshots = new Map<string, readonly IRes[]>();

  private state: CommentOverlayState = createIdleCommentOverlayState();

  private visible = false;

  private error: string | null = null;

  private handoffThreadUrl: string | null = null;

  private screen: ThreadScreen | null = null;

  private isPaused = false;

  /** 再開した時刻。離れていた間のレスを飛ばし終えるまでの間だけ入る。 */
  private resumedAt: number | null = null;

  private snapshot: CommentOverlayControllerSnapshot = {
    state: this.state,
    isPaused: this.isPaused,
    handoffThreadUrl: this.handoffThreadUrl,
    visible: this.visible,
    error: this.error,
  };

  private publishQueue: Promise<void> = Promise.resolve();

  private operationQueue: Promise<void> = Promise.resolve();

  private settingsUnsubscribe: (() => void) | null = null;

  private visibilityUnsubscribe: (() => void) | null = null;

  private multiThreadSession: CommentOverlayMultiThreadSession | null = null;

  private systemMessageSequence = 0;

  constructor({
    eventBus,
    platform,
    getSettings,
    subscribeSettings,
    multiThreadSource,
  }: CommentOverlayControllerDependencies) {
    this.eventBus = eventBus;
    this.platform = platform;
    this.subscribeSettings = subscribeSettings ?? null;
    this.multiThreadSource = multiThreadSource ?? null;
    const readSettings = getSettings ?? (() => ({ ...DEFAULT_COMMENT_OVERLAY_SETTINGS }));
    // 設定の保存元が将来増えても、Mainから出るeventは必ず正規化済みの値にする。
    this.getSettings = () => normalizeCommentOverlaySettings(readSettings());
    this.subscribeToVisibility();
  }

  getSnapshot = (): CommentOverlayControllerSnapshot => this.snapshot;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getThreadResponses(threadUrl: string): readonly IRes[] | null {
    return this.responseSnapshots.get(threadUrl) ?? null;
  }

  private rememberThreadResponses(threadUrl: string, responses: readonly IRes[]): void {
    const boundedResponses =
      responses.length > MAX_RESPONSES_PER_SNAPSHOT
        ? responses.slice(-MAX_RESPONSES_PER_SNAPSHOT)
        : responses;
    this.responseSnapshots.delete(threadUrl);
    this.responseSnapshots.set(threadUrl, boundedResponses);

    // 変更理由: スレッドを移動するたびに全レス配列をMapへ残すと、長時間利用で
    // Overlayを表示していなくてもcontroller側のsnapshotが増え続けるため、スレッド数と
    // 1スレッドあたりのレス数を直近だけ保持する。syncThreadの差分計算には呼び出し元の
    // 完全な配列を使うため、実況中の新着判定はこの再開用snapshot制限の影響を受けない。
    while (this.responseSnapshots.size > MAX_RESPONSE_SNAPSHOT_COUNT) {
      const oldestThreadUrl = this.responseSnapshots.keys().next().value;
      if (oldestThreadUrl === undefined) break;
      this.responseSnapshots.delete(oldestThreadUrl);
    }
  }

  /** ThreadPageの確定済みsnapshotを受け取り、実況中だけ新着差分を送信する。 */
  syncThread(
    threadUrl: string,
    responses: readonly IRes[],
    options: {
      ownResponseNumbers?: ReadonlySet<number>;
      updateIntervalMilliseconds?: number;
    } = {},
  ): void {
    this.rememberThreadResponses(threadUrl, responses);
    if (
      this.state.status !== "running" ||
      this.state.targetThreadUrl !== threadUrl ||
      this.isPaused
    ) {
      return;
    }

    const result = collectNewCommentBatch(
      this.state,
      threadUrl,
      responses.map((response) => toCommentResponse(response, options.ownResponseNumbers)),
    );
    this.state = result.state;
    if (this.state.cursor?.lastResponseNumber !== this.snapshot.state.cursor?.lastResponseNumber) {
      this.notify();
    }
    const comments = this.dropCommentsPostedWhilePaused(
      result.batch?.comments ?? [],
      options.updateIntervalMilliseconds,
    );
    if (result.batch && comments.length > 0) {
      const batch = {
        ...result.batch,
        comments: comments.map((comment) => ({ ...comment, sourceThreadUrl: threadUrl })),
        ...(options.updateIntervalMilliseconds !== undefined
          ? { updateIntervalMilliseconds: options.updateIntervalMilliseconds }
          : {}),
      };
      void this.publish({ version: 1, type: "batch", batch }).catch((error: unknown) => {
        this.reportError("[ChLens] コメントOverlay eventの送信に失敗しました:", error);
      });
    }
  }

  /**
   * 離れていた間に投稿されたコメントを除く。
   *
   * 戻った直後の取得には、離れていた間のレスがまとめて入る。全部流すと画面が埋まり、番組からも
   * 遅れるため、見続けていれば流れていたはずの直近1回分だけを残す。
   */
  private dropCommentsPostedWhilePaused(
    comments: readonly CommentCandidate[],
    updateIntervalMilliseconds = 0,
  ): readonly CommentCandidate[] {
    if (this.resumedAt == null) return comments;

    const oldestPostedAt = this.resumedAt - updateIntervalMilliseconds;
    const remaining = comments.filter((comment) => {
      const postedAt = parseResTimestamp({ date: comment.date ?? "" });
      return postedAt == null || postedAt >= oldestPostedAt;
    });
    if (remaining.length > 0) this.resumedAt = null;
    return remaining;
  }

  /**
   * タブの状態を受け取り、いま見ているスレのコメントだけが流れる状態に保つ。
   *
   * 変更理由: 実況の対象を開始時のスレに固定していたため、別のタブで別のスレを開くと、画面で見て
   * いるスレと流れるコメントが別々になった。見えていない間は止め、タブから消えたら終える。
   */
  updateScreen(screen: ThreadScreen): void {
    this.screen = screen;
    this.followScreen();
  }

  private followScreen(): void {
    const { targetThreadUrl } = this.state;
    if (this.state.status !== "running" || targetThreadUrl == null || this.screen == null) return;

    if (this.isFollowedThreadClosed()) {
      void this.enqueueOperation(async () => {
        // 受付順を待つ間に別のスレの実況が始まっていれば、そちらは止めない。
        if (!this.isFollowedThreadClosed()) return;
        recordDebugEvent("comment-overlay", "実況しているスレがタブからなくなったため終了します", {
          targetThreadUrl: this.state.targetThreadUrl,
        });
        await this.stopSession();
      }).catch((error: unknown) => {
        logger.error("スレを閉じたあとのコメント実況の停止に失敗しました:", error);
      });
      return;
    }

    const { visibleThreadUrls } = this.screen;
    const isPaused = !this.getFollowedThreadUrls().some((url) => visibleThreadUrls.has(url));
    if (isPaused === this.isPaused) return;

    this.isPaused = isPaused;
    recordDebugEvent(
      "comment-overlay",
      isPaused ? "実況しているスレが隠れたため一時停止します" : "実況を再開します",
      {
        targetThreadUrl,
        // ログファイルではURLがホスト名だけになるため、引き継ぎ待ちかどうかを値で残す。
        isHandoffPending: this.handoffThreadUrl != null,
        latestResponseNumber: this.state.cursor?.lastResponseNumber ?? null,
      },
    );
    this.notify();
    if (!isPaused) {
      this.resumedAt = Date.now();
      return;
    }

    this.stopMultiThreadSession();
    // 画面に出たコメントは流し切り、まだ出ていないコメントだけを取り除く。
    void this.publish(createResetEvent(targetThreadUrl, [], this.getSettings(), true)).catch(
      (error: unknown) => {
        this.reportError("[ChLens] コメント実況の一時停止をOverlayへ送れませんでした:", error);
      },
    );
  }

  /** 実況の対象と、引き継ぎを待っている移動先。 */
  private getFollowedThreadUrls(): readonly string[] {
    return [this.state.targetThreadUrl, this.handoffThreadUrl].filter((url) => url != null);
  }

  private isFollowedThreadClosed(): boolean {
    const { screen } = this;
    return (
      this.state.status === "running" &&
      screen != null &&
      !this.getFollowedThreadUrls().some((url) => screen.openThreadUrls.has(url))
    );
  }

  /**
   * 自動スレ移動の移動先を、実況の引き継ぎ先として予約する。
   *
   * 変更理由: 移動先の画面が「選択中のタブで、直前の履歴が実況の対象か」から引き継ぎを
   * 推測していたため、別のタブを見ている間や固定タブからの移動では実況が前のスレに残り、
   * OFF→ONするまで新着が流れなかった。移動する側が移動先を伝え、画面の状態に頼らず引き継ぐ。
   */
  reserveHandoff(fromThreadUrl: string, toThreadUrl: string): void {
    if (this.state.status !== "running") return;
    // 引き継ぎを終える前に続けて移動した場合も、最後の移動先まで追う。
    const isFollowingSource =
      this.state.targetThreadUrl === fromThreadUrl || this.handoffThreadUrl === fromThreadUrl;
    if (!isFollowingSource) return;

    this.handoffThreadUrl = toThreadUrl === this.state.targetThreadUrl ? null : toThreadUrl;
    recordDebugEvent("comment-overlay", "実況の引き継ぎ先を予約しました", {
      targetThreadUrl: this.state.targetThreadUrl,
      fromThreadUrl,
      handoffThreadUrl: this.handoffThreadUrl,
    });
    this.notify();
  }

  start(
    threadUrl: string,
    responses?: readonly IRes[],
    options: {
      preserveVisibleComments?: boolean;
      ownResponseNumbers?: ReadonlySet<number>;
    } = {},
  ): Promise<void> {
    return this.enqueueOperation(() => this.startSession(threadUrl, responses, options));
  }

  private async startSession(
    threadUrl: string,
    responses: readonly IRes[] | undefined,
    options: { preserveVisibleComments?: boolean; ownResponseNumbers?: ReadonlySet<number> },
  ): Promise<void> {
    const snapshot = responses ?? this.getThreadResponses(threadUrl) ?? [];
    const isHandoff = this.handoffThreadUrl === threadUrl;
    // 変更理由: 前回の一時的な送信失敗を、再試行できた開始状態へ持ち越さない。
    this.error = null;
    this.handoffThreadUrl = null;
    this.isPaused = false;
    this.resumedAt = null;
    this.stopMultiThreadSession();
    this.rememberThreadResponses(threadUrl, snapshot);
    this.state = startCommentOverlay(
      threadUrl,
      snapshot.map((response) => toCommentResponse(response, options.ownResponseNumbers)),
    );
    recordDebugEvent("comment-overlay", "コメント実況を開始します", {
      targetThreadUrl: threadUrl,
      isHandoff,
      latestResponseNumber: this.state.cursor?.lastResponseNumber ?? null,
    });
    // 移動先を読み込む間に別のタブへ移っていれば、引き継いだうえで一時停止しておく。
    this.followScreen();
    this.notify();

    try {
      await this.applyVisibility(true);
      // 通常開始は表示履歴を切り替えるが、次スレ移動だけは画面上を流れている
      // 前スレのコメントを最後まで見せるため、呼び出し側の意図をeventへ残す。
      await this.publish(
        createResetEvent(
          threadUrl,
          snapshot,
          this.getSettings(),
          options.preserveVisibleComments === true,
          options.ownResponseNumbers,
        ),
      );
      this.subscribeToSettings();
      this.startMultiThreadSession(threadUrl);
    } catch (error: unknown) {
      this.unsubscribeFromSettings();
      this.state = stopCommentOverlay(this.state);
      if (this.visible) {
        try {
          // reset送信に失敗した場合も、表示だけが残って操作不能にならないよう戻す。
          await this.applyVisibility(false);
        } catch (rollbackError: unknown) {
          logger.error("コメント実況の開始失敗後のOverlay非表示に失敗しました:", rollbackError);
        }
      }
      this.reportError("[ChLens] コメント実況の開始に失敗しました:", error);
      throw error;
    }
  }

  stop(): Promise<void> {
    return this.enqueueOperation(() => this.stopSession());
  }

  private async stopSession(): Promise<void> {
    this.handoffThreadUrl = null;
    this.isPaused = false;
    this.resumedAt = null;
    this.stopMultiThreadSession();
    this.unsubscribeFromSettings();
    this.error = null;
    this.state = stopCommentOverlay(this.state);
    this.notify();
    try {
      await this.applyVisibility(false);
    } catch (error: unknown) {
      this.reportError("[ChLens] コメント実況Overlayの停止に失敗しました:", error);
      throw error;
    }
  }

  setVisible(visible: boolean): Promise<void> {
    return this.enqueueOperation(() => this.applyVisibility(visible));
  }

  private enqueueOperation(operation: () => Promise<void>): Promise<void> {
    // 表示IPCやreset送信の途中で次の開始・停止が割り込むと、古いhideが新しいshowを
    // 打ち消す。セッション全体を受付順に実行し、失敗後も次の操作を再試行できるようにする。
    const next = this.operationQueue.then(operation);
    this.operationQueue = next.catch(() => undefined);
    return next;
  }

  private async applyVisibility(visible: boolean): Promise<void> {
    // 別WebViewからの通知と実ウィンドウには遅延があるため、キャッシュ一致でも省略しない。
    // ONを押せば必ずnative showが実行され、状態がずれた後にも再表示できるようにする。
    recordDebugEvent("comment-overlay", "Overlayの表示切り替えを開始します", {
      requestedVisible: visible,
      previousVisible: this.visible,
    });

    try {
      if (visible) {
        await this.platform.show();
      } else {
        await this.platform.hide();
      }
    } catch (error: unknown) {
      this.reportError(
        `[ChLens] コメントOverlayの${visible ? "表示" : "非表示"}に失敗しました:`,
        error,
      );
      throw error;
    }

    this.visible = visible;
    this.error = null;
    this.notify();
    recordDebugEvent("comment-overlay", "Overlayの表示切り替えが完了しました", { visible });
  }

  async updateSettings(): Promise<void> {
    if (this.state.status !== "running" || this.state.targetThreadUrl == null) return;

    try {
      await this.publish({
        version: 1,
        type: "settings",
        settings: this.getSettings(),
      });
    } catch (error: unknown) {
      this.reportError("[ChLens] コメントOverlay設定の送信に失敗しました:", error);
      throw error;
    }
  }

  async publishSystemMessage(threadUrl: string, message: string): Promise<void> {
    const text = message.trim();
    if (
      !text ||
      this.state.status !== "running" ||
      this.state.targetThreadUrl == null ||
      this.state.targetThreadUrl !== threadUrl ||
      this.isPaused ||
      !this.visible
    ) {
      return;
    }

    this.systemMessageSequence += 1;
    try {
      await this.publish({
        version: 1,
        type: "system",
        threadUrl: this.state.targetThreadUrl,
        comment: {
          responseNumber: 0,
          text,
          author: "ChLens",
          isSystem: true,
          systemId: `${threadUrl}:${this.systemMessageSequence}`,
          sourceThreadUrl: threadUrl,
        },
      });
    } catch (error: unknown) {
      this.reportError("[ChLens] コメント実況の通知コメント送信に失敗しました:", error);
      throw error;
    }
  }

  private notify(): void {
    this.snapshot = {
      state: this.state,
      isPaused: this.isPaused,
      handoffThreadUrl: this.handoffThreadUrl,
      visible: this.visible,
      error: this.error,
    };
    for (const listener of this.listeners) listener();
  }

  private reportError(message: string, error: unknown): void {
    logger.error(message, error);
    this.error = message;
    this.notify();
  }

  private subscribeToSettings(): void {
    if (this.subscribeSettings == null || this.settingsUnsubscribe != null) return;

    try {
      this.settingsUnsubscribe = this.subscribeSettings(() => {
        void this.handleSettingsUpdated();
      });
    } catch (error: unknown) {
      logger.error("コメントOverlay設定の変更監視登録に失敗しました:", error);
    }
  }

  private async handleSettingsUpdated(): Promise<void> {
    try {
      await this.updateSettings();
      if (this.state.status !== "running" || this.state.targetThreadUrl == null) return;

      if (this.getSettings().fetchAllCandidateThreads === true) {
        if (this.multiThreadSession == null) {
          this.startMultiThreadSession(this.state.targetThreadUrl);
        }
      } else if (this.multiThreadSession != null) {
        this.stopMultiThreadSession();
        this.discardCandidateComments(this.state.targetThreadUrl);
      }
    } catch (error: unknown) {
      // 設定反映の失敗は実況を停止せず、送信失敗の詳細だけを既存経路へ渡す。
      logger.error("コメントOverlay設定の反映に失敗しました:", error);
    }
  }

  private startMultiThreadSession(threadUrl: string): void {
    if (
      this.multiThreadSource == null ||
      this.isPaused ||
      this.state.status !== "running" ||
      this.state.targetThreadUrl !== threadUrl ||
      this.getSettings().fetchAllCandidateThreads !== true
    ) {
      return;
    }

    this.stopMultiThreadSession();
    const session = new CommentOverlayMultiThreadSession({
      threadUrl,
      source: this.multiThreadSource,
      onBatch: (sourceThreadUrl, responses) => {
        if (this.multiThreadSession !== session) return;
        this.consumeMultiThreadBatch(threadUrl, sourceThreadUrl, responses);
      },
      onFinished: () => {
        if (this.multiThreadSession !== session) return;
        this.multiThreadSession = null;
        this.discardCandidateComments(threadUrl);
      },
    });
    this.multiThreadSession = session;
    session.start();
  }

  private consumeMultiThreadBatch(
    threadUrl: string,
    sourceThreadUrl: string,
    responses: readonly IRes[],
  ): void {
    if (
      this.state.status !== "running" ||
      this.state.targetThreadUrl !== threadUrl ||
      this.multiThreadSession == null
    ) {
      return;
    }

    const comments = responses
      .map((response) => toCommentResponse(response))
      .map((response) => projectCommentResponse(response))
      .filter((comment): comment is NonNullable<ReturnType<typeof projectCommentResponse>> => {
        return comment !== null;
      })
      .map((comment) => ({ ...comment, sourceThreadUrl }));
    if (comments.length === 0) return;

    const latestResponseNumber = responses.reduce(
      (latest, response) => Math.max(latest, Number.isFinite(response.num) ? response.num : latest),
      0,
    );
    void this.publish({
      version: 1,
      type: "batch",
      batch: {
        threadUrl,
        comments,
        latestResponseNumber,
        updateIntervalMilliseconds: CANDIDATE_POLL_INTERVAL_MS,
      },
    }).catch((error: unknown) => {
      this.reportError("[ChLens] 候補スレのコメント送信に失敗しました:", error);
    });
  }

  private stopMultiThreadSession(): void {
    const session = this.multiThreadSession;
    this.multiThreadSession = null;
    session?.stop();
  }

  /** 画面に出る前の候補スレのコメントを取り除き、開いているスレのコメントだけを残す。 */
  private discardCandidateComments(threadUrl: string): void {
    if (this.state.status !== "running" || this.state.targetThreadUrl !== threadUrl) return;
    void this.publish({
      version: 1,
      type: "source-filter",
      threadUrl,
      keepSourceThreadUrl: threadUrl,
    }).catch((error: unknown) => {
      this.reportError("[ChLens] 候補スレ整理のOverlay通知に失敗しました:", error);
    });
  }

  private subscribeToVisibility(): void {
    if (this.visibilityUnsubscribe != null) return;

    void this.platform
      .watchVisibility((visible) => {
        if (this.visible === visible) return;

        // MainとOverlayは別WebViewなので、Overlayの閉じる操作後もMain側の
        // ステータスバーから正しく再表示できるよう、native状態をcontrollerへ戻す。
        this.visible = visible;
        this.notify();
      })
      .then((unsubscribe) => {
        this.visibilityUnsubscribe = unsubscribe;
      })
      .catch((error: unknown) => {
        logger.error("コメントOverlayの表示状態監視開始に失敗しました:", error);
      });
  }

  private unsubscribeFromSettings(): void {
    const unsubscribe = this.settingsUnsubscribe;
    this.settingsUnsubscribe = null;
    if (unsubscribe == null) return;

    try {
      unsubscribe();
    } catch (error: unknown) {
      logger.error("コメントOverlay設定の変更監視解除に失敗しました:", error);
    }
  }

  private publish(event: CommentOverlayEvent): Promise<void> {
    const next = this.publishQueue.then(() => this.eventBus.publish(event));
    // 送信失敗後も次の新着eventを送れるよう、内部queueだけは解決状態へ戻す。
    this.publishQueue = next.catch(() => undefined);
    return next;
  }
}
