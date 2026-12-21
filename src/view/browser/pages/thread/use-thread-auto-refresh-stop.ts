import { resolveThreadAutoRefreshStop } from "src/features/auto-refresh/browser/auto-refresh-stop";
import { useBoardResponseLimit } from "src/view/browser/pages/thread/use-board-response-limit";
import { isAutoRefreshStoppedForPage } from "src/view/browser/state/tabs/auto-refresh-pages";
import type { Tab, ThreadPage } from "src/view/browser/types";

interface UseThreadAutoRefreshStopParams {
  tab: Tab | undefined;
  page: ThreadPage;
  isAutoNextThreadEnabled: boolean;
  canAutoAdvance: boolean;
  responseCount: number;
  expired: boolean;
  missingFromSubject: boolean;
}

/**
 * 自動更新を止めるかどうかを、dat落ち・スレ上限・手動停止の記録から決める。
 *
 * 変更理由: dat落ちの停止記録は不確定subject応答や別窓再マウントでも保持し、次スレ探索も止める。
 */
export function useThreadAutoRefreshStop({
  tab,
  page,
  isAutoNextThreadEnabled,
  canAutoAdvance,
  responseCount,
  expired,
  missingFromSubject,
}: UseThreadAutoRefreshStopParams) {
  const responseLimit = useBoardResponseLimit(page.threadUrl);
  const isAutoRefreshStopped = tab ? isAutoRefreshStoppedForPage(tab, page) : false;
  const stop = resolveThreadAutoRefreshStop({
    autoNextThreadEnabled: isAutoNextThreadEnabled,
    responseCount,
    responseLimit,
    expired,
    missingFromSubject,
    stopped: isAutoRefreshStopped,
  });
  return {
    responseLimit,
    isAutoRefreshStopped,
    ...stop,
    isNextThreadFeatureEnabled: isAutoNextThreadEnabled && canAutoAdvance,
  };
}
