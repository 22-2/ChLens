import { useEffect, useRef, useState } from "react";
import { registerDebugStateProvider } from "src/app/debug/debug-api";
import { recordDebugEvent } from "src/app/debug/debug-log";
import { createLogger } from "src/app/logger";
import { parseArchiveReplayTimestamp } from "src/features/archive-replay/domain";
import {
  type ArchiveReplayOverlayEvent,
  type ArchiveReplayOverlayEventBus,
  createArchiveReplayOverlayEventBus,
} from "src/features/archive-replay/platform";
import {
  calculateCommentDisplayDelays,
  type CommentCandidate,
  CommentClockOffsetEstimator,
  commentIdentity,
  type CommentOverlaySettings,
  DEFAULT_COMMENT_OVERLAY_SETTINGS,
  normalizeCommentOverlaySettings,
} from "src/features/comment-overlay/domain";
import {
  type CommentOverlayEvent,
  type CommentOverlayEventBus,
  type CommentOverlayGeometry,
  type CommentOverlayWindowPlatform,
  commentOverlayWindowPlatform,
  createCommentOverlayEventBus,
  DEFAULT_COMMENT_OVERLAY_GEOMETRY,
} from "src/features/comment-overlay/platform";
import { publishCommentOverlayJump } from "src/features/comment-overlay/platform/jump-events";
import {
  DEFAULT_COMMENT_HISTORY_LIMIT,
  OverlayStage,
} from "src/features/comment-overlay/ui/OverlayStage";
import { useOverlayPointerCapture } from "src/features/comment-overlay/ui/use-overlay-pointer-capture";

import { OverlayStageBoundary } from "./OverlayStageBoundary";

const logger = createLogger("view/comment-overlay");

const MAX_COMMENT_HISTORY = DEFAULT_COMMENT_HISTORY_LIMIT;

export interface OverlayAppProps {
  archiveReplayEventBus?: ArchiveReplayOverlayEventBus;
  eventBus?: CommentOverlayEventBus;
  platform?: CommentOverlayWindowPlatform;
}

function formatSize({ width, height }: CommentOverlayGeometry): string {
  return `${width}x${height}`;
}

/** Tauriのnative windowと、Storybookでも検証できるOverlayStageを接続する。 */
export function OverlayApp({
  archiveReplayEventBus: providedArchiveReplayEventBus,
  eventBus: providedEventBus,
  platform = commentOverlayWindowPlatform,
}: OverlayAppProps = {}) {
  const [defaultArchiveReplayEventBus] = useState(createArchiveReplayOverlayEventBus);
  const [defaultEventBus] = useState(createCommentOverlayEventBus);
  const archiveReplayEventBus = providedArchiveReplayEventBus ?? defaultArchiveReplayEventBus;
  const eventBus = providedEventBus ?? defaultEventBus;
  const [comments, setComments] = useState<readonly CommentCandidate[]>([]);
  const [stageKey, setStageKey] = useState(0);
  const [overlayGeometry, setOverlayGeometry] = useState<CommentOverlayGeometry>(
    DEFAULT_COMMENT_OVERLAY_GEOMETRY,
  );
  const [settings, setSettings] = useState<CommentOverlaySettings>(() => ({
    ...DEFAULT_COMMENT_OVERLAY_SETTINGS,
  }));
  const activeThreadUrlRef = useRef<string | null>(null);
  const seenResponseNumbersRef = useRef(new Set<string>());
  const seenResponseOrderRef = useRef<string[]>([]);
  const archiveReplaySessionRef = useRef<string | null>(null);
  const [isArchiveReplay, setIsArchiveReplay] = useState(false);
  const liveQueueEpochRef = useRef(0);
  const [archiveReplayPlaying, setArchiveReplayPlaying] = useState(true);
  const [placementGuideActive, setPlacementGuideActive] = useState(false);
  const overlayRootRef = useRef<HTMLElement>(null);
  useOverlayPointerCapture(overlayRootRef);

  // 大きさの変化は追従先の窓をドラッグする間に続けて届くため、1件ずつ記録せず直近だけを覚える。
  const lastSizeChangeRef = useRef<{ from: string; to: string; time: number } | null>(null);
  const describeStage = () => ({
    commentCount: comments.length,
    geometry: overlayGeometry,
    lastSizeChange: lastSizeChangeRef.current && {
      from: lastSizeChangeRef.current.from,
      to: lastSizeChangeRef.current.to,
      agoMs: Date.now() - lastSizeChangeRef.current.time,
    },
    settings,
    isArchiveReplay,
    isStageMounted: overlayRootRef.current?.querySelector(".comment-overlay-stage") != null,
  });
  const describeStageRef = useRef(describeStage);
  useEffect(() => {
    describeStageRef.current = describeStage;
  });
  useEffect(() => registerDebugStateProvider("overlayStage", () => describeStageRef.current()), []);

  useEffect(() => {
    let disposed = false;
    let unsubscribe: (() => void) | null = null;
    let flowTimer: ReturnType<typeof setTimeout> | null = null;
    // 流す予定時刻の早い順に並べる。候補スレの取得が重なっても投稿の順序で混ぜて流す。
    const commentQueue: { comment: CommentCandidate; displayAt: number }[] = [];
    const clockOffsetEstimator = new CommentClockOffsetEstimator();
    let lastBatch: { commentCount: number; additionCount: number; time: number } | null = null;
    // 「送ったのに流れない」とき、届いていないのか、待機中なのか、描画で止まったのかを見分ける。
    const unregisterDebugState = registerDebugStateProvider("overlayQueue", () => ({
      activeThreadUrl: activeThreadUrlRef.current,
      waitingCount: commentQueue.length,
      nextDisplayInMs: commentQueue[0] ? commentQueue[0].displayAt - Date.now() : null,
      lastBatch: lastBatch && {
        commentCount: lastBatch.commentCount,
        additionCount: lastBatch.additionCount,
        agoMs: Date.now() - lastBatch.time,
      },
    }));

    const handleEvent = (event: CommentOverlayEvent): void => {
      if (event.type === "settings") {
        // 設定更新では既存コメントを消さず、実行中の速度と表示条件だけを次の描画へ反映する。
        setSettings(normalizeCommentOverlaySettings(event.settings));
        return;
      }

      if (event.type === "source-filter") {
        if (archiveReplaySessionRef.current !== null) return;
        if (activeThreadUrlRef.current !== event.threadUrl) return;

        // 分裂スレの取得を終えたら、すでに画面へ出たコメントは自然に流し切り、
        // まだ待機中の候補スレのコメントだけを捨てる。EdgeLiveViewerの
        // 「表示中は継続・queueだけ整理」という切り替えを維持するための境界。
        for (let index = commentQueue.length - 1; index >= 0; index -= 1) {
          const comment = commentQueue[index]?.comment;
          if (comment?.sourceThreadUrl && comment.sourceThreadUrl !== event.keepSourceThreadUrl) {
            commentQueue.splice(index, 1);
          }
        }
        if (commentQueue.length === 0 && flowTimer) {
          // 候補の分だけを捨てた後に古いtimerを残すと、空queueを待つだけの
          // callbackが発生するため、次のコメント到着時にすぐ再利用できるよう解除する。
          clearTimeout(flowTimer);
          flowTimer = null;
        }
        setComments((current) =>
          current.filter(
            (comment) =>
              !comment.sourceThreadUrl || comment.sourceThreadUrl === event.keepSourceThreadUrl,
          ),
        );
        return;
      }

      if (event.type === "system") {
        if (archiveReplaySessionRef.current !== null) return;
        const identity = commentIdentity(event.comment);
        if (seenResponseNumbersRef.current.has(identity)) return;
        seenResponseNumbersRef.current.add(identity);
        seenResponseOrderRef.current.push(identity);
        while (seenResponseOrderRef.current.length > MAX_COMMENT_HISTORY) {
          const expiredIdentity = seenResponseOrderRef.current.shift();
          if (expiredIdentity !== undefined) {
            seenResponseNumbersRef.current.delete(expiredIdentity);
          }
        }

        // EdgeLiveViewerの通知コメントは取得レスとは別の即時表示として扱い、
        // 次スレのresetが届いても「表示中のコメントを残す」境界を越えないようにする。
        setComments((current) => {
          const next = [...current, event.comment];
          return next.length > MAX_COMMENT_HISTORY ? next.slice(-MAX_COMMENT_HISTORY) : next;
        });
        return;
      }

      // 再生窓が表示を占有している間は、Main側のlive batchを混ぜない。
      // 別event名だけでは既に投入済みのlive queueを止められないため、timer側でもepochを検証する。
      if (archiveReplaySessionRef.current !== null) return;

      const { batch } = event;
      const preserveVisibleComments =
        event.type === "reset" && event.preserveVisibleComments === true;
      if (event.type === "reset" || activeThreadUrlRef.current !== batch.threadUrl) {
        // 変更理由: スレが変わった時に前スレのlane・レス番号を再利用すると、別スレの
        // コメントが混ざるため、表示履歴と重複判定を同時に初期化する。resetは同じ
        // スレッドの実況を再開した場合にもこの境界を明示的に通過させる。
        activeThreadUrlRef.current = batch.threadUrl;
        seenResponseNumbersRef.current.clear();
        seenResponseOrderRef.current = [];
        if (flowTimer) clearTimeout(flowTimer);
        flowTimer = null;
        commentQueue.length = 0;
        if (!preserveVisibleComments) {
          setComments([]);
          setStageKey((current) => current + 1);
        }
        if (event.type === "reset") {
          recordDebugEvent(
            "comment-overlay",
            "Overlayが実況の開始を受け取りました",
            { threadUrl: batch.threadUrl, preserveVisibleComments },
            { withStack: false },
          );
          // 設定は実況開始時にだけ反映し、表示中のコメントを毎batch再配置しない。
          setSettings(normalizeCommentOverlaySettings(event.settings));
        }
      }

      const additions = batch.comments.filter((comment) => {
        const identity = commentIdentity(comment);
        if (seenResponseNumbersRef.current.has(identity)) return false;
        seenResponseNumbersRef.current.add(identity);
        seenResponseOrderRef.current.push(identity);
        return true;
      });
      lastBatch = {
        commentCount: batch.comments.length,
        additionCount: additions.length,
        time: Date.now(),
      };
      if (additions.length === 0) return;

      while (seenResponseOrderRef.current.length > MAX_COMMENT_HISTORY) {
        const expiredIdentity = seenResponseOrderRef.current.shift();
        if (expiredIdentity !== undefined) {
          seenResponseNumbersRef.current.delete(expiredIdentity);
        }
      }

      const receivedAt = Date.now();
      const postedTimes = additions.map((comment) =>
        comment.date ? parseArchiveReplayTimestamp(comment.date) : null,
      );
      const delays = calculateCommentDisplayDelays({
        postedTimes,
        receivedAt,
        updateIntervalMilliseconds: batch.updateIntervalMilliseconds,
        clockOffsetMilliseconds: clockOffsetEstimator.observe(postedTimes, receivedAt),
      });
      for (const [index, comment] of additions.entries()) {
        // 自分のレスは書き込みが届いたことをすぐ確かめたいため、投稿の間隔より優先する。
        const displayAt = comment.isOwn ? receivedAt : receivedAt + (delays[index] ?? 0);
        commentQueue.push({ comment, displayAt });
      }
      commentQueue.sort((left, right) => left.displayAt - right.displayAt);
      releaseDueComments();
    };

    const releaseDueComments = (): void => {
      if (flowTimer) clearTimeout(flowTimer);
      flowTimer = null;
      const now = Date.now();
      const nextIndex = commentQueue.findIndex(({ displayAt }) => displayAt > now);
      // Reactはstate更新関数を再実行できるため、待機列の消費はその外で一度だけ行う。
      const dueComments = commentQueue
        .splice(0, nextIndex < 0 ? commentQueue.length : nextIndex)
        .map(({ comment }) => comment);
      if (dueComments.length > 0) {
        setComments((current) => {
          const next = [...current, ...dueComments];
          return next.length > MAX_COMMENT_HISTORY ? next.slice(-MAX_COMMENT_HISTORY) : next;
        });
      }

      const upcoming = commentQueue[0];
      if (!upcoming) return;
      const queueEpoch = liveQueueEpochRef.current;
      flowTimer = setTimeout(
        () => {
          flowTimer = null;
          if (
            queueEpoch !== liveQueueEpochRef.current ||
            archiveReplaySessionRef.current !== null
          ) {
            commentQueue.length = 0;
            return;
          }
          releaseDueComments();
        },
        Math.ceil(upcoming.displayAt - now),
      );
    };

    void eventBus
      .subscribe(handleEvent)
      .then((cleanup) => {
        if (disposed) {
          cleanup();
          return;
        }
        unsubscribe = cleanup;
      })
      .catch((error: unknown) => {
        logger.error("コメントOverlay eventの購読に失敗しました:", error);
      });

    return () => {
      disposed = true;
      unregisterDebugState();
      if (flowTimer) clearTimeout(flowTimer);
      flowTimer = null;
      commentQueue.length = 0;
      unsubscribe?.();
    };
  }, [eventBus]);

  useEffect(() => {
    let disposed = false;
    let unsubscribe: (() => void) | null = null;
    const archiveSeenRef = new Set<string>();
    let archiveGeneration = 0;

    const handleArchiveReplayEvent = (event: ArchiveReplayOverlayEvent): void => {
      if (event.type === "reset") {
        archiveGeneration = event.generation ?? 0;
        archiveReplaySessionRef.current = event.sessionId;
        setIsArchiveReplay(true);
        setArchiveReplayPlaying(false);
        liveQueueEpochRef.current += 1;
        archiveSeenRef.clear();
        setComments([]);
        setStageKey((current) => current + 1);
        return;
      }

      if (archiveReplaySessionRef.current !== event.sessionId) return;
      if (event.type === "seek") {
        if (event.generation < archiveGeneration) return;
        archiveGeneration = event.generation;
        archiveSeenRef.clear();
        // 表示中のStageは作り直さず、移動前の入力と待機コメントだけを捨てる。
        setComments([]);
        return;
      }
      if (event.type === "stop") {
        archiveReplaySessionRef.current = null;
        setIsArchiveReplay(false);
        setArchiveReplayPlaying(true);
        liveQueueEpochRef.current += 1;
        archiveSeenRef.clear();
        setComments([]);
        setStageKey((current) => current + 1);
        return;
      }

      if (event.type === "playback") {
        setArchiveReplayPlaying(event.playing);
        return;
      }

      if ((event.generation ?? 0) !== archiveGeneration) return;
      const identity = commentIdentity(event.comment);
      if (archiveSeenRef.has(identity)) return;
      archiveSeenRef.add(identity);
      setComments((current) => {
        const next = [...current, event.comment];
        return next.length > MAX_COMMENT_HISTORY ? next.slice(-MAX_COMMENT_HISTORY) : next;
      });
    };

    void archiveReplayEventBus
      .subscribe(handleArchiveReplayEvent)
      .then((cleanup) => {
        if (disposed) {
          cleanup();
          return;
        }
        unsubscribe = cleanup;
      })
      .catch((error: unknown) => {
        logger.error("過去実況Overlay eventの購読に失敗しました:", error);
      });

    return () => {
      disposed = true;
      unsubscribe?.();
      archiveSeenRef.clear();
    };
  }, [archiveReplayEventBus]);

  useEffect(() => {
    let unwatchGeometry: (() => void) | null = null;
    let unwatchVisibility: (() => void) | null = null;
    let disposed = false;
    void platform
      // 配置の復元・保存はMainが担当し、このWebViewから追従中の範囲を上書きしない。
      .getGeometry()
      .then((geometry) => {
        if (!disposed && geometry) {
          setOverlayGeometry(geometry);
        }
      })
      .catch((error: unknown) => {
        logger.error("コメントOverlayのgeometry取得に失敗しました:", error);
      });
    void platform
      .watchGeometry((geometry: CommentOverlayGeometry) => {
        if (disposed) return;
        const from = formatSize(describeStageRef.current().geometry);
        const to = formatSize(geometry);
        if (from !== to) lastSizeChangeRef.current = { from, to, time: Date.now() };
        // 位置変更だけではStageを再描画せず、コメントのCSSアニメーションを維持する。
        setOverlayGeometry((current) =>
          current.width === geometry.width && current.height === geometry.height
            ? current
            : geometry,
        );
      })
      .then((cleanup) => {
        if (disposed) {
          cleanup();
          return;
        }
        unwatchGeometry = cleanup;
      })
      .catch((error: unknown) => {
        logger.error("コメントOverlayのgeometry監視開始に失敗しました:", error);
      });

    void platform
      .watchVisibility(() => {})
      .then((cleanup) => {
        if (disposed) {
          cleanup();
          return;
        }
        unwatchVisibility = cleanup;
      })
      .catch((error: unknown) => {
        logger.error("コメントOverlayの表示状態監視開始に失敗しました:", error);
      });

    return () => {
      disposed = true;
      unwatchGeometry?.();
      unwatchVisibility?.();
    };
  }, [platform]);

  useEffect(() => {
    // 調整窓で範囲をドラッグしている間だけ、適用先のこの画面に枠を出す。
    let disposed = false;
    let unwatch: (() => void) | null = null;
    void platform
      .watchPlacementGuide?.(setPlacementGuideActive)
      .then((cleanup) => {
        if (disposed) cleanup();
        else unwatch = cleanup;
      })
      .catch((error: unknown) => {
        logger.error("コメントOverlayの調整枠の監視開始に失敗しました:", error);
      });
    return () => {
      disposed = true;
      unwatch?.();
    };
  }, [platform]);

  return (
    <main
      ref={overlayRootRef}
      className="comment-overlay-window"
      data-testid="comment-overlay-window"
    >
      {placementGuideActive && (
        <div
          className="comment-overlay-window__placement-guide"
          data-testid="comment-overlay-placement-guide"
        />
      )}
      <OverlayStageBoundary
        key={stageKey}
        describeContext={describeStage}
        // 原因になったコメントを残すと、作り直しても同じところで落ちる。
        onFailed={() => setComments([])}
      >
        <OverlayStage
          className="comment-overlay-window__comment-layer"
          comments={comments}
          stageWidth={DEFAULT_COMMENT_OVERLAY_GEOMETRY.width}
          stageHeight={DEFAULT_COMMENT_OVERLAY_GEOMETRY.height}
          containerWidth={overlayGeometry.width}
          containerHeight={overlayGeometry.height}
          // 変更理由: 画像用に下端を空けると、画像がない間もレーンが約4割減って混雑時に詰まる。
          // EdgeLiveViewerと同じく画面全体へ流し、画像とは重ねて文字を手前に描く。
          durationSeconds={settings.durationSeconds}
          // 変更理由: コメントと画像の透明度を別々に調整できるよう、Overlay全体ではなく各要素へ適用する。
          commentOpacity={settings.commentOpacity}
          imageOpacity={settings.imageOpacity}
          maxQueueSize={settings.maxQueueSize}
          // 過去実況は投稿時刻に合わせて流すため、laneが埋まってもqueueへ積み残さない。
          // 通常実況は重なりより衝突防止を優先し、空きlaneができるまで待たせる。
          collisionMode={isArchiveReplay ? "adaptive" : "strict"}
          backlogPolicy={isArchiveReplay ? "drop" : settings.maxQueueSize > 0 ? "queue" : "drop"}
          scaleToContainer
          scaleReferenceWidth={DEFAULT_COMMENT_OVERLAY_GEOMETRY.width}
          scaleReferenceHeight={DEFAULT_COMMENT_OVERLAY_GEOMETRY.height}
          playing={isArchiveReplay ? archiveReplayPlaying : true}
          interactive
          // 変更理由: 過去ログだけでなく通常実況のコメントからも、元レスへ移動できるようにする。
          onCommentJump={(comment) => {
            if (!comment.sourceThreadUrl || comment.responseNumber <= 0) return;
            void publishCommentOverlayJump({
              threadUrl: comment.sourceThreadUrl,
              responseNumber: comment.responseNumber,
            }).catch((error: unknown) => {
              logger.error("コメントOverlayからのレスジャンプ要求に失敗しました:", error);
            });
          }}
          showCommentInfo={false}
          backgroundColor="transparent"
        />
      </OverlayStageBoundary>
    </main>
  );
}
