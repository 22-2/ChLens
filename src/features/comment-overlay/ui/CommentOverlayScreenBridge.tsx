import { useEffect } from "react";
import { commentOverlayController } from "src/features/comment-overlay/application";
import type { ThreadScreen } from "src/features/comment-overlay/application/controller";
import { useAllPanes } from "src/view/browser/state/tabs/use-tab-store";
import { getCurrentPage, type Pane, type Tab } from "src/view/browser/types";

function getThreadUrls(tabs: readonly Tab[]): ReadonlySet<string> {
  return new Set(
    tabs.map(getCurrentPage).flatMap((page) => (page.type === "thread" ? [page.threadUrl] : [])),
  );
}

/** 分割表示と切り離した窓も含めて、選択中のタブに出ているスレを「見えている」とみなす。 */
export function readThreadScreen(panes: readonly Pane[]): ThreadScreen {
  return {
    visibleThreadUrls: getThreadUrls(
      panes.flatMap((pane) => pane.tabs.filter((tab) => tab.id === pane.activeTabId)),
    ),
    openThreadUrls: getThreadUrls(panes.flatMap((pane) => pane.tabs)),
  };
}

/** いま見ているスレのコメントだけが流れるよう、タブの状態をコメント実況へ伝える。 */
export function CommentOverlayScreenBridge() {
  const { panes } = useAllPanes();

  useEffect(() => {
    commentOverlayController.updateScreen(readThreadScreen(panes));
  }, [panes]);

  return null;
}
