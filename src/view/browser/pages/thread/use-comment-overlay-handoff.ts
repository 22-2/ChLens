import { useEffect } from "react";
import { createLogger } from "src/app/logger";
import type { useCommentOverlay } from "src/features/comment-overlay/application/use-comment-overlay";
import type { useThreadData } from "src/features/thread/browser/use-thread-data";
import type { ThreadPage as ThreadPageType } from "src/view/browser/types";

const logger = createLogger("view/browser");

type ThreadDataResult = ReturnType<typeof useThreadData>;
type CommentOverlay = ReturnType<typeof useCommentOverlay>;

/**
 * 次スレ移動後も、直前のスレッドを対象にしていたコメント実況を新スレッドへ引き継ぐ。
 *
 * 自動スレ移動でも、利用者が次スレを選んだときでも、移動元が予約した引き継ぎ先に従う。
 * 固定タブから開いた新しいタブや、読み込みの途中で裏へ回ったタブでも引き継ぐ。
 */
export function useCommentOverlayHandoff({
  page,
  responses,
  loading,
  isAutoRefreshEnabled,
  commentOverlaySnapshot,
  commentOverlayController,
  ownResNums,
}: {
  page: ThreadPageType;
  responses: ThreadDataResult["responses"];
  loading: boolean;
  isAutoRefreshEnabled: boolean;
  commentOverlaySnapshot: CommentOverlay["snapshot"];
  commentOverlayController: CommentOverlay["controller"];
  ownResNums: ReadonlySet<number>;
}) {
  const isCommentOverlayVisible =
    commentOverlaySnapshot.state.status === "running" && commentOverlaySnapshot.visible;
  useEffect(() => {
    if (
      !isAutoRefreshEnabled ||
      !isCommentOverlayVisible ||
      loading ||
      responses.length === 0 ||
      page.threadUrl !== commentOverlaySnapshot.handoffThreadUrl
    ) {
      return;
    }

    // 変更理由: 次スレ移動の直後は直前のスレッドがOverlayの対象のままなので、
    // 新スレッドの初回取得完了後にbaselineごと切り替え、旧レスを流さず表示を継続する。
    void commentOverlayController
      .start(page.threadUrl, responses, {
        preserveVisibleComments: true,
        ownResponseNumbers: ownResNums,
      })
      .catch((error: unknown) => {
        logger.error("次スレ移動後のコメント実況引き継ぎに失敗しました:", error);
      });
  }, [
    commentOverlayController,
    commentOverlaySnapshot.handoffThreadUrl,
    isAutoRefreshEnabled,
    isCommentOverlayVisible,
    loading,
    ownResNums,
    page.threadUrl,
    responses,
  ]);
}
