import type { CommentOverlayController, CommentOverlayControllerSnapshot } from "./controller";
import { getThreadPlayback } from "./thread-playback";

/**
 * 表示中の画面から見て、実況の操作の対象が動いているか。
 * スレ以外の画面には対象のスレがないため、離れたスレの実況を止める操作として扱う。
 */
export function isCommentOverlayFollowing(
  snapshot: CommentOverlayControllerSnapshot,
  threadUrl: string | null,
): boolean {
  if (threadUrl == null) return snapshot.state.status === "running";
  const { isTarget, isHandoffPending } = getThreadPlayback(snapshot, threadUrl);
  return isTarget || isHandoffPending;
}

/**
 * 実況の開始・表示切り替え・停止を、ステータス項目と同じ順序で実行する。
 * 別のスレを実況しているときは、表示中のスレへ切り替える。
 *
 * 変更理由: ステータス項目とコマンドパレットが別々に判定すると、実況中の表示切り替えと
 * 新規開始の境界がずれるため、判定を一箇所へ集約する。
 */
export function toggleCommentOverlayFlow(
  controller: CommentOverlayController,
  snapshot: CommentOverlayControllerSnapshot,
  threadUrl: string | null,
): Promise<void> {
  if (isCommentOverlayFollowing(snapshot, threadUrl)) {
    // 表示中なら停止し、非表示なら実況を止めずに表示だけ戻す。
    return snapshot.visible ? controller.stop() : controller.setVisible(true);
  }

  if (threadUrl == null) {
    // 停止中で対象スレッドもない場合は、開始先が決まらないので何もしない。
    return Promise.resolve();
  }
  return controller.start(threadUrl);
}
