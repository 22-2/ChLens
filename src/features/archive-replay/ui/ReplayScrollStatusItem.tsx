import { LocateFixed } from "lucide-react";
import { STATUS_BAR_PRIORITY } from "src/view/browser/components/status-bar-priority";
import { StatusBarItem } from "src/view/browser/components/StatusBar";
import { useTabStore } from "src/view/browser/state/tabs/use-tab-store";

import {
  isReplayScrollStopped,
  returnToReplayPosition,
  useArchiveReplayPositionStore,
} from "../browser/position-store";

/**
 * 過去実況の自動スクロールが止まっている間だけ、専用タブのステータスバーに戻るボタンを出す。
 * 変更理由: 手のスクロールで自動的に止めるため、止まっていることと再開の方法を、
 * スクロールした画面の中で分かるようにする。
 */
export function ReplayScrollStatusItem() {
  const { viewTab } = useTabStore();
  const position = useArchiveReplayPositionStore((state) =>
    state.windowVisible ? state.position : null,
  );
  const scrollPaused = useArchiveReplayPositionStore((state) => state.scrollPaused);
  const isWaitingThread = useArchiveReplayPositionStore((state) => state.waitingRequest !== null);
  if (position?.tabId !== viewTab.id || !isReplayScrollStopped(position, scrollPaused)) {
    return null;
  }
  // 再生が別のスレへ進んだときは、押すとスレが切り替わることを先に伝える。
  const label = isWaitingThread ? "再生中のスレへ移動" : "再生位置へ戻る";
  return (
    <StatusBarItem
      id="archive-replay-scroll"
      alignment="right"
      priority={STATUS_BAR_PRIORITY.right.archiveReplayScroll}
      interactive
    >
      <button
        type="button"
        className="status-bar__btn"
        onClick={returnToReplayPosition}
        title="過去実況の自動スクロールは止まっています"
      >
        <LocateFixed size={16} aria-hidden="true" /> <span>{label}</span>
      </button>
    </StatusBarItem>
  );
}
