import { type MouseEvent as ReactMouseEvent, useCallback } from "react";
import { isTauriAndroidBuild } from "src/app/platform/runtime";
import type { IToastService } from "src/service-container/interfaces";
import { requestReplaySeekToResponse } from "src/view/browser/pages/thread/request-replay-seek";
import { useBlankAreaDoubleClickRefresh } from "src/view/browser/pages/thread/use-blank-area-double-click-refresh";

/** 1回のクリックで別の操作をする部分。続けて押したときに再生位置まで動かさない。 */
const CLICKABLE_SELECTOR = [
  "a, button, input, textarea, select, video, audio, [role='button']",
  ".res__id, .res__rep, .res__link, .res__thumb, .res__media-embed",
].join(", ");

/** ダブルクリックしたレスの番号。レス以外の場所や、ポップアップ内のレスではnullを返す。 */
function findReplaySeekTarget(target: Element): number | null {
  if (target.closest(CLICKABLE_SELECTOR)) return null;
  // 返信のポップアップは読むために開くもので、別のスレのレスも出る。右クリックの再生項目と同じく除く。
  if (target.closest('[data-popup="true"]')) return null;
  const responseNumber = Number(
    target.closest<HTMLElement>("article[data-res-num]")?.dataset.resNum,
  );
  return Number.isInteger(responseNumber) && responseNumber > 0 ? responseNumber : null;
}

/**
 * スレ画面のダブルクリック。通常のスレでは空白部分で再読み込みし、
 * 過去実況の専用タブではレスのどこでも、そのレスの時刻へ再生位置を移す。
 *
 * 変更理由: 専用タブは再読み込みできないため、同じ操作を再生位置の移動に使える。
 * 時刻の表示だけを対象にすると的が小さく、動画を見ながら素早く合わせられない。
 */
export function useThreadDoubleClick({
  isArchiveReplay,
  threadUrl,
  canRefresh,
  viewWindow,
  requestManualRefresh,
  toast,
}: {
  isArchiveReplay: boolean;
  threadUrl: string;
  canRefresh: boolean;
  viewWindow: Window;
  requestManualRefresh: () => void;
  toast: Pick<IToastService, "error">;
}) {
  const refresh = useBlankAreaDoubleClickRefresh({ canRefresh, viewWindow, requestManualRefresh });
  const seekReplay = useCallback(
    (event: ReactMouseEvent) => {
      if (isTauriAndroidBuild()) return;
      const responseNumber = findReplaySeekTarget(event.target as Element);
      if (responseNumber === null) return;
      // ダブルクリックで選ばれた単語を残すと、文字の選択中とみなされて画面が再生に付いてこない。
      viewWindow.getSelection()?.removeAllRanges();
      // 動画を見ながら続けて合わせられるよう、再生窓は前に出さない。
      requestReplaySeekToResponse({ threadUrl, responseNumber, background: true }, toast);
    },
    [threadUrl, toast, viewWindow],
  );
  return isArchiveReplay ? seekReplay : refresh;
}
