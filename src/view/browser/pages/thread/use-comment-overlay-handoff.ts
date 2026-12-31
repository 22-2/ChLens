import { useEffect } from "react";
import { createLogger } from "src/app/logger";
import type { useCommentOverlay } from "src/features/comment-overlay/application/use-comment-overlay";
import type { useThreadData } from "src/features/thread/browser/use-thread-data";
import type { Tab, ThreadPage as ThreadPageType } from "src/view/browser/types";

const logger = createLogger("view/browser");

type ThreadDataResult = ReturnType<typeof useThreadData>;
type CommentOverlay = ReturnType<typeof useCommentOverlay>;

/**
 * 次スレ移動後も、直前のスレッドを対象にしていたコメント実況を新スレッドへ引き継ぐ。
 *
 * 自動スレ移動は移動元が予約した引き継ぎ先に従い、裏のタブや固定タブから開いた新しいタブでも引き継ぐ。
 * 利用者が手動で次スレへ移ったときは予約がないため、操作中のタブの直前の履歴から判断する。
 */
export function useCommentOverlayHandoff({
  page,
  responses,
  loading,
  isOverlayTarget,
  isAutoRefreshEnabled,
  commentOverlaySnapshot,
  navigationTab,
  commentOverlayController,
  ownResNums,
}: {
  page: ThreadPageType;
  responses: ThreadDataResult["responses"];
  loading: boolean;
  isOverlayTarget: boolean;
  isAutoRefreshEnabled: boolean;
  commentOverlaySnapshot: CommentOverlay["snapshot"];
  navigationTab: Tab;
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
      page.threadUrl === commentOverlaySnapshot.state.targetThreadUrl
    ) {
      return;
    }
    const previousPage = navigationTab.history[navigationTab.currentIndex - 1];
    const isReserved = commentOverlaySnapshot.handoffThreadUrl === page.threadUrl;
    const isMovedInFocusedTab =
      isOverlayTarget &&
      previousPage?.type === "thread" &&
      previousPage.threadUrl === commentOverlaySnapshot.state.targetThreadUrl;
    if (!isReserved && !isMovedInFocusedTab) return;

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
    navigationTab.currentIndex,
    navigationTab.history,
    commentOverlayController,
    commentOverlaySnapshot.handoffThreadUrl,
    commentOverlaySnapshot.state.targetThreadUrl,
    isAutoRefreshEnabled,
    isCommentOverlayVisible,
    isOverlayTarget,
    loading,
    ownResNums,
    page.threadUrl,
    responses,
  ]);
}
