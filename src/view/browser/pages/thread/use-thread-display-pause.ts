import { useManualThreadPause } from "src/features/auto-refresh/browser/manual-pause-store";
import { usePopupAutoScrollPauseSetting } from "src/features/auto-refresh/browser/use-popup-auto-scroll-pause-setting";

interface UseThreadDisplayPauseParams {
  tabId: string;
  threadUrl: string;
  isActive: boolean;
  isAutoRefreshEnabled: boolean;
  popupCount: number;
}

/**
 * スレの取得・追従・キュー再生を止めるかどうかを返す。手動の一時停止と、ポップアップを読む間の待機の二つを見る。
 *
 * 変更理由: ポップアップを読む間は取得・追従・キュー再生を一緒に待機する。
 * ポップアップ待機は表示中のタブだけで判定し、非表示タブのOverlay実況を止めない。
 */
export function useThreadDisplayPause({
  tabId,
  threadUrl,
  isActive,
  isAutoRefreshEnabled,
  popupCount,
}: UseThreadDisplayPauseParams): boolean {
  const { enabled: pauseAutoScrollOnPopup } = usePopupAutoScrollPauseSetting();
  const manuallyPaused = useManualThreadPause(tabId, threadUrl, isAutoRefreshEnabled);
  return manuallyPaused || (isActive && pauseAutoScrollOnPopup && popupCount > 0);
}
