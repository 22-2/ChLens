import type { CommentOverlayControllerSnapshot } from "./controller";

export interface ThreadPlayback {
  /** 実況の対象になっているスレか。Overlayを非表示にしている間も含む。 */
  isTarget: boolean;
  /** 自動スレ移動の移動先で、実況の引き継ぎを待っているスレか。 */
  isHandoffPending: boolean;
  /** このスレのコメントを画面に流しているか。引き継ぎを待つ間も含む。 */
  isFlowing: boolean;
}

/** 実況の状態から、指定したスレが実況に関わっているかを求める。 */
export function getThreadPlayback(
  { state, handoffThreadUrl, visible }: CommentOverlayControllerSnapshot,
  threadUrl: string,
): ThreadPlayback {
  const isRunning = state.status === "running";
  const isTarget = isRunning && state.targetThreadUrl === threadUrl;
  const isHandoffPending = isRunning && handoffThreadUrl === threadUrl;
  return {
    isTarget,
    isHandoffPending,
    // 変更理由: 移動先が立った直後は取得に失敗することがある。裏のタブでも取り直して引き継げるよう、
    // 引き継ぎを待つ間も実況中として扱う。
    isFlowing: visible && (isTarget || isHandoffPending),
  };
}
