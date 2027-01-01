import { useManualThreadPause } from "src/features/auto-refresh/browser/manual-pause-store";
import { usePopupAutoScrollPauseSetting } from "src/features/auto-refresh/browser/use-popup-auto-scroll-pause-setting";

interface UseThreadDisplayPauseParams {
  tabId: string;
  threadUrl: string;
  isActive: boolean;
  isAutoRefreshEnabled: boolean;
  popupCount: number;
  /** スレ本文で文字を選んでいるか（長押しでの選択を含み、ポップアップ内の選択は含まない）。 */
  isTextSelecting: boolean;
}

/**
 * スレの取得・追従・キュー再生を止めるかどうかを返す。手動の一時停止、ポップアップを読む間の待機、
 * 本文の文字を選んでいる間の待機を見る。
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
  isTextSelecting,
}: UseThreadDisplayPauseParams): boolean {
  const { enabled: pauseAutoScrollOnPopup } = usePopupAutoScrollPauseSetting();
  const manuallyPaused = useManualThreadPause(tabId, threadUrl, isAutoRefreshEnabled);
  // 文字の選択は表示中のタブでしか起きないが、非表示タブに残った選択でOverlay実況を止めないよう isActive も見る。
  const pausedBySelection = isActive && isTextSelecting;
  return (
    manuallyPaused || pausedBySelection || (isActive && pauseAutoScrollOnPopup && popupCount > 0)
  );
}
