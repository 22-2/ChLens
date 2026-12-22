import { commandPalette } from "src/view/browser/commands/command-palette-store";
import type { QuickAccessPage } from "src/view/browser/utils/tab-pages";

import type { NavigationMenuAction } from "./navigation-menu";

export interface NavigationMenuDeps {
  viewWindow: Window;
  toggleFilterFromMenu: () => void;
  openQuickAccessPage: (page: QuickAccessPage) => void;
  openQuickAccessPageInNewTab: (page: QuickAccessPage) => void;
}

/** ナビゲーションメニューの操作を実行する。コマンドパレットや各種パネルへの作用はここに集める。 */
export function runNavigationMenuAction(
  action: NavigationMenuAction,
  deps: NavigationMenuDeps,
): void {
  switch (action.type) {
    case "open-command-palette":
      commandPalette.open("command", deps.viewWindow);
      return;
    case "toggle-filter":
      deps.toggleFilterFromMenu();
      return;
    case "open-quick-access":
      if (action.inNewTab) {
        deps.openQuickAccessPageInNewTab(action.page);
      } else {
        deps.openQuickAccessPage(action.page);
      }
      return;
  }
}
