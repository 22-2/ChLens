import { AlertTriangle, MessagesCircle, Move } from "lucide-react";
import React, { useCallback, useRef, useState } from "react";
import { createLogger } from "src/app/logger";
import { isTauriRuntime } from "src/app/platform/runtime";
import {
  getArchiveReplayThreadCapabilities,
  useArchiveReplayPositionStore,
} from "src/features/archive-replay/browser/position-store";
import {
  isCommentOverlayFollowing,
  toggleCommentOverlayFlow,
} from "src/features/comment-overlay/application/flow-toggle";
import { useCommentOverlay } from "src/features/comment-overlay/application/use-comment-overlay";
import { useOpenOverlayPlacementWindow } from "src/features/comment-overlay/ui/OverlayPlacementWindow";
import { MiniWindow } from "src/view/browser/components/MiniWindow";
import {
  MiniWindowNote,
  MiniWindowSection,
  MiniWindowSeparator,
  MiniWindowSlider,
  MiniWindowToggle,
} from "src/view/browser/components/MiniWindowControls";
import { STATUS_BAR_PRIORITY } from "src/view/browser/components/status-bar-priority";
import { StatusBarItem } from "src/view/browser/components/StatusBar";
import { useConfigNumberSetting } from "src/view/browser/hooks/use-config-number-setting";
import { useMiniWindowTrigger } from "src/view/browser/hooks/use-mini-window-trigger";
import { useTabStore } from "src/view/browser/state/tabs/use-tab-store";

const logger = createLogger("comment-overlay");

interface CommentOverlayStatusItemProps {
  isActive: boolean;
}

/** Tauri版のスレッドだけに実況操作を表示し、Browser版のUI契約を変えない。 */
export const CommentOverlayStatusItem: React.FC<CommentOverlayStatusItemProps> = ({ isActive }) => {
  const { viewPage, viewTab } = useTabStore();
  const replayPosition = useArchiveReplayPositionStore((state) =>
    state.windowVisible ? state.position : null,
  );
  const { controller, snapshot } = useCommentOverlay();
  const openOverlayPlacementWindow = useOpenOverlayPlacementWindow();
  const [isFlowChanging, setIsFlowChanging] = useState(false);
  const flowChangingRef = useRef(false);
  const commentOpacity = useConfigNumberSetting("comment_overlay_comment_opacity");
  const imageOpacity = useConfigNumberSetting("comment_overlay_image_opacity");
  const isTauri = isTauriRuntime();
  const threadUrl = viewPage.type === "thread" ? viewPage.threadUrl : null;
  const threadCapabilities =
    threadUrl == null
      ? null
      : getArchiveReplayThreadCapabilities(replayPosition, viewTab.id, threadUrl);
  // 変更理由: 別スレッドへ移動した後に、直前のスレッド向け操作が開いたままに
  // 見えないよう、ステータス項目の対象が変わるタイミングで小窓を閉じる。
  const {
    triggerRef: miniWindowTriggerRef,
    anchor: miniWindowAnchor,
    toggle: toggleMiniWindow,
    close: closeMiniWindow,
  } = useMiniWindowTrigger(threadUrl);

  const isRunning = snapshot.state.status === "running";
  // 変更理由: 別のスレを実況中でもONと表示していたため、いま見ているスレが流れていると誤解した。
  const isFollowing = isCommentOverlayFollowing(snapshot, threadUrl);
  const isFollowingOther = isRunning && !isFollowing;
  const isFlowing = snapshot.visible && isFollowing;
  const isPaused = isRunning && snapshot.visible && snapshot.isPaused;
  const errorLabel = snapshot.error == null ? null : `コメント実況エラー: ${snapshot.error}`;

  const handleFlowToggle = useCallback(() => {
    if (flowChangingRef.current || (!isRunning && !threadUrl)) return;
    // Reactの次の描画前の連打もrefで抑え、完了前の古いON/OFF状態で逆操作を始めない。
    flowChangingRef.current = true;
    setIsFlowChanging(true);
    // 変更理由: Overlay表示と実況開始は利用者にとって同じ操作なので、単一ボタンから
    // controller.startへ渡し、表示だけONで新着が流れない中間状態を作らない。
    void toggleCommentOverlayFlow(controller, snapshot, threadUrl)
      .catch((error: unknown) => {
        logger.error("コメント実況の切り替えに失敗しました:", error);
      })
      .finally(() => {
        flowChangingRef.current = false;
        setIsFlowChanging(false);
      });
  }, [controller, isRunning, snapshot, threadUrl]);

  const openPlacementWindow = useCallback(() => {
    // 調整は別窓で行うため小窓は閉じる。切り離したタブの窓から開いた場合も、
    // クリック元の窓を起点にしてポップアップ許可を引き継ぐ。
    const sourceWindow = miniWindowTriggerRef.current?.ownerDocument.defaultView ?? undefined;
    closeMiniWindow();
    openOverlayPlacementWindow(sourceWindow);
  }, [closeMiniWindow, miniWindowTriggerRef, openOverlayPlacementWindow]);

  if (!isTauri || !isActive || (threadUrl == null && !isRunning)) {
    return null;
  }

  const flowLabel = isFlowing ? "コメントを画面に流す: ON" : "コメントを画面に流す: OFF";
  const isReplay = threadCapabilities?.isReadOnly === true;
  const statusLabel = isReplay
    ? "コメントOverlay制御: 過去実況"
    : (errorLabel ??
      (isPaused
        ? "コメントOverlay制御: 一時停止中（実況中のスレを表示すると再開します）"
        : isFollowingOther
          ? "コメントOverlay制御: ほかのスレを実況中"
          : isFlowing
            ? "コメントOverlay制御: 実況中・表示中"
            : "コメントOverlay制御: 停止中"));
  const flowNote = isFollowingOther
    ? "ほかのスレを実況中です。ONにすると、このスレへ切り替えます"
    : isPaused
      ? "スレを離れているため一時停止中です。スレへ戻ると再開します"
      : "表示中のスレッドの新着レスをOverlayへ流します";

  return (
    <>
      {/* 実況操作を左端へ置き、実況中も共通のボタン色を使ってバー全体の見た目を揃える。 */}
      <StatusBarItem
        id="comment-overlay-status"
        alignment="right"
        priority={STATUS_BAR_PRIORITY.right.commentOverlay}
        title={statusLabel}
        interactive
      >
        <button
          ref={miniWindowTriggerRef}
          type="button"
          className="status-bar__btn"
          onClick={toggleMiniWindow}
          title={statusLabel}
          aria-label={statusLabel}
        >
          {/* 変更理由: 通常の単一メッセージと区別し、複数レスの実況機能を示す。 */}
          {errorLabel ? (
            <AlertTriangle size={13} aria-hidden="true" />
          ) : (
            <MessagesCircle size={13} aria-hidden="true" />
          )}
          <span className="status-bar__btn-label">実況</span>
        </button>
      </StatusBarItem>

      {miniWindowAnchor && (
        <MiniWindow
          title="コメントOverlay"
          anchor={miniWindowAnchor}
          onClose={closeMiniWindow}
          triggerRef={miniWindowTriggerRef}
        >
          {isReplay ? (
            <MiniWindowSection>
              <MiniWindowNote>再生の開始・停止は過去実況再生ウィンドウで操作します</MiniWindowNote>
            </MiniWindowSection>
          ) : (
            <MiniWindowSection>
              <MiniWindowToggle
                label="コメントを画面に流す"
                checked={isFlowing}
                onToggle={handleFlowToggle}
                disabled={isFlowChanging || (!isRunning && threadUrl == null)}
                busy={isFlowChanging}
                buttonLabel={flowLabel}
              />
              <MiniWindowNote>{flowNote}</MiniWindowNote>
            </MiniWindowSection>
          )}

          <MiniWindowSeparator />

          {/* 変更理由: 流れる様子を見ながら加減できるよう、透明度は設定画面ではなくこの小窓で調整する。 */}
          <MiniWindowSection>
            <MiniWindowSlider
              label="コメントの不透明度"
              min={10}
              max={100}
              step={5}
              value={commentOpacity.value}
              valueLabel={`${commentOpacity.value}%`}
              onChange={commentOpacity.setValue}
            />
            <MiniWindowSlider
              label="画像の不透明度"
              min={10}
              max={100}
              step={5}
              value={imageOpacity.value}
              valueLabel={`${imageOpacity.value}%`}
              onChange={imageOpacity.setValue}
            />
          </MiniWindowSection>

          <MiniWindowSeparator />

          <MiniWindowSection>
            <button type="button" className="mini-window__action-btn" onClick={openPlacementWindow}>
              <Move size={14} aria-hidden="true" />
              <span>表示位置を調整…</span>
            </button>
          </MiniWindowSection>

          {errorLabel && (
            <>
              <MiniWindowSeparator />
              <MiniWindowSection>
                <MiniWindowNote>{errorLabel}</MiniWindowNote>
              </MiniWindowSection>
            </>
          )}
        </MiniWindow>
      )}
    </>
  );
};
