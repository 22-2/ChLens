import {
  Columns2,
  ExternalLink,
  List,
  Pin,
  PinOff,
  RotateCcw,
  Search,
  Trash2,
  X,
} from "lucide-react";
import React, { useCallback, useMemo } from "react";
import {
  readBookmarkStatus,
  useBookmarkRevision,
} from "src/features/bookmark/browser/use-bookmark-revision";
import { closedTabMenuItems } from "src/features/tabs/browser/closed-tab-menu-items";
import { useDetachedTabController } from "src/features/tabs/browser/use-detached-tab-controller";
import { useTabCommandRunner } from "src/features/tabs/browser/use-tab-command-runner";
import {
  createThreadBookmarkMenuItem,
  createThreadCopyMenuItem,
} from "src/features/thread/ui/thread-context-menu-items";
import { clearCachedThreadReadState } from "src/features/thread-list/ui/thread-list-cache";
import type { CommandRequest } from "src/view/browser/commands/command-runtime";
import { runCommandRequest } from "src/view/browser/commands/command-runtime";
import { TAB_COMMAND_IDS } from "src/view/browser/commands/tab-command-runtime";
import { deleteThreadLogAndCloseTab } from "src/view/browser/commands/thread-log-actions";
import { useOptionalBottomPanel } from "src/view/browser/hooks/use-bottom-panel";
import { useToast } from "src/view/browser/hooks/use-toast";
import { useViewSurface } from "src/view/browser/hooks/use-view-surface";
import { tabActions } from "src/view/browser/state/tabs/tab-store-actions";
import {
  getWindowPanes,
  hasClosableOtherTabs,
  hasClosableRightTabs,
  listTabMoveDestinations,
  MAX_PANES,
} from "src/view/browser/state/tabs/tab-store-selectors";
import { useTabStore } from "src/view/browser/state/tabs/use-tab-store";
import { useWindowId } from "src/view/browser/state/tabs/use-window-scope";
import { MAIN_WINDOW_ID } from "src/view/browser/state/tabs/window-model";
import type { Tab } from "src/view/browser/types";
import { getCurrentPage } from "src/view/browser/types";
import { ContextMenu, ContextMenuItem } from "src/view/browser/ui/ContextMenu";
import { getBoardUrlFromThreadUrl } from "src/view/browser/utils/link-routing";
import { createBoardPage } from "src/view/browser/utils/tab-pages";

interface MenuPosition {
  x: number;
  y: number;
}

interface Props {
  tab: Tab;
  position: MenuPosition;
  onClose: () => void;
}

/** 空のまとまりを除き、まとまりの間にだけ区切り線を入れる。 */
function joinMenuSections(sections: readonly ContextMenuItem[][]): ContextMenuItem[] {
  return sections
    .filter((section) => section.length > 0)
    .flatMap((section, index) =>
      index === 0 ? section : [{ id: `sep-${index}`, separator: true }, ...section],
    );
}

export const TabContextMenu: React.FC<Props> = ({ tab, position, onClose }) => {
  const { state, dispatch, stateRef } = useTabStore();
  const runTabCommand = useTabCommandRunner(tab.id);
  const { detachTab, reattachTab } = useDetachedTabController();
  const bottomPanel = useOptionalBottomPanel();
  const toast = useToast();
  const viewSurface = useViewSurface();
  const { window: viewWindow } = viewSurface;
  const bookmarkRevision = useBookmarkRevision();
  const runTargetCommand = useCallback(
    (request: CommandRequest) => {
      void runCommandRequest(request, { surface: viewSurface, toast });
    },
    [toast, viewSurface],
  );

  const currentPage = getCurrentPage(tab);
  const isThread = currentPage.type === "thread";
  const tabIsDetached = useWindowId() !== MAIN_WINDOW_ID;

  // 閉じたタブがあるか
  const hasClosedTabs = state.closedTabs.length > 0;

  const items = useMemo(() => {
    // 移動先は、メニューを開いた時点のストア全体から求める。
    const allDestinations = stateRef?.current
      ? listTabMoveDestinations(stateRef.current, tab.id)
      : [];
    const mainDestinations = allDestinations.filter(
      (destination) => destination.windowId === MAIN_WINDOW_ID,
    );
    // 変更理由: 別窓のタブは「メイン画面へ戻す」が元のペインへ戻すので、
    // 本窓のペインが1つだけなら同じ操作を重ねて出さない。
    const moveDestinations =
      tabIsDetached && mainDestinations.length === 1
        ? allDestinations.filter((destination) => destination.windowId !== MAIN_WINDOW_ID)
        : allDestinations;
    const owner = stateRef?.current.panes.find((pane) =>
      pane.tabs.some((item) => item.id === tab.id),
    );
    const ownerWindowId = owner?.windowId ?? MAIN_WINDOW_ID;

    const canCloseOthers = hasClosableOtherTabs(state.tabs, tab.id);
    const canCloseBelow = hasClosableRightTabs(state.tabs, tab.id);
    const closeItems: ContextMenuItem[] = [
      {
        id: "close",
        label: "タブを閉じる",
        // ホームを含む通常タブは共通の終了規則に従う。
        disabled: tab.pinned,
        icon: <X />,
        onSelect: () => runTabCommand(TAB_COMMAND_IDS.CLOSE),
      },
      {
        // 一括終了も対象タブの所有ペインに限定し、固定タブは既存コマンドの規則で残す。
        id: "close-multiple",
        label: "まとめて閉じる",
        disabled: !canCloseOthers && !canCloseBelow,
        icon: <X />,
        submenu: [
          {
            id: "close-other",
            label: "他のタブ",
            disabled: !canCloseOthers,
            onSelect: () => runTabCommand(TAB_COMMAND_IDS.CLOSE_OTHER),
          },
          {
            id: "close-below",
            label: "下のタブ",
            disabled: !canCloseBelow,
            onSelect: () => runTabCommand(TAB_COMMAND_IDS.CLOSE_RIGHT),
          },
        ],
      },
    ];

    const paneItems: ContextMenuItem[] = [];
    // 変更理由: ドラッグしなくても、対象タブと直下のタブを左右に並べて見比べられるようにする。
    // 分割できる余地があり、直下にタブがあるときだけ表示する。
    const ownerIndex = owner?.tabs.findIndex((item) => item.id === tab.id) ?? -1;
    const belowTab = owner && ownerIndex >= 0 ? owner.tabs[ownerIndex + 1] : undefined;
    if (
      owner &&
      belowTab &&
      stateRef?.current &&
      getWindowPanes(stateRef.current, ownerWindowId).length < MAX_PANES
    ) {
      paneItems.push({
        id: "split-with-below",
        label: "下のタブと2ペイン表示",
        onSelect: () => {
          // 左ペインに対象タブを表示してから、直下のタブを右の新しいペインへ移す。
          dispatch(tabActions.selectTab(tab.id));
          dispatch({
            type: "TRANSFER_TAB",
            tabId: belowTab.id,
            to: {
              windowId: ownerWindowId,
              splitPaneId: owner.id,
              newPaneId: crypto.randomUUID(),
              side: "right",
            },
          });
        },
      });
    }
    if (
      owner &&
      stateRef.current.panes.filter((pane) => (pane.windowId ?? MAIN_WINDOW_ID) === ownerWindowId)
        .length > 1
    ) {
      // タブを閉じずに分割を解除できるよう、対象タブの窓を明示する。
      paneItems.push({
        id: "close-pane",
        label: "分割を解除",
        onSelect: () => dispatch({ ...tabActions.closePane(), paneId: owner.id }),
      });
    }
    for (const destination of moveDestinations) {
      paneItems.push({
        id: `move-to-${destination.paneId}`,
        label: destination.label,
        onSelect: () =>
          runTabCommand(TAB_COMMAND_IDS.MOVE, {
            destination: { windowId: destination.windowId, paneId: destination.paneId },
          }),
      });
    }

    const tabItems: ContextMenuItem[] = [
      {
        id: "pin",
        label: tab.pinned ? "タブの固定を解除" : "タブを固定",
        icon: tab.pinned ? <PinOff /> : <Pin />,
        onSelect: () =>
          runTabCommand(TAB_COMMAND_IDS.PIN_SET, {
            pinned: !tab.pinned,
          }),
      },
      // 変更理由: ページ種別で別窓可否を分けず、どのタブも同じメニューで切り離せるようにする。
      {
        id: "detach-tab",
        label: tabIsDetached ? "メイン画面へ戻す" : "別窓で開く",
        // 固定タブは移動しない。
        disabled: tab.pinned,
        icon: <ExternalLink />,
        onSelect: () => {
          if (tabIsDetached) {
            reattachTab(tab.id);
            return;
          }

          const opened = detachTab(tab.id);
          // 窓の生成に成功した時だけ同じペインの下部パネルを閉じ、
          // ポップアップブロック時は入力中のパネルを残す。
          if (opened) {
            bottomPanel?.closePanel();
          } else {
            // ログだけでは操作結果が分からないため、利用者へも失敗理由を伝える。
            toast.error("別窓を開けませんでした。ポップアップ設定を確認してください");
          }
        },
      },
    ];
    // 変更理由: ペインと窓が増えるほど移動先の行も増えるため、使える操作があるときだけ1行にまとめて出す。
    if (paneItems.length > 0) {
      tabItems.push({ id: "pane", label: "ペイン", icon: <Columns2 />, submenu: paneItems });
    }

    const threadItems: ContextMenuItem[] = [];
    const deleteItems: ContextMenuItem[] = [];
    if (isThread) {
      const threadPage = currentPage as { threadUrl: string; title: string };
      const boardUrl = deriveBoardUrl(threadPage.threadUrl);
      const target = { title: threadPage.title, url: threadPage.threadUrl };
      // ブックマーク更新通知だけでもメニューのラベルを再生成するため、revisionを参照する。
      void bookmarkRevision;
      threadItems.push(
        createThreadBookmarkMenuItem({
          target,
          isBookmarked: readBookmarkStatus(threadPage.threadUrl),
          runCommand: runTargetCommand,
        }),
        createThreadCopyMenuItem(target, runTargetCommand),
      );
      // 対象が非選択タブでも、そのタブを選んでから同じペインの検索画面を開く。
      for (const [searchType, label] of [
        ["next", "次スレ候補を検索"],
        ["related", "関連スレを検索"],
      ] as const) {
        threadItems.push({
          id: `search-${searchType}-thread`,
          label,
          icon: <Search />,
          onSelect: () => {
            viewWindow.dispatchEvent(
              new CustomEvent("chlens:tab-thread-search", {
                detail: { tabId: tab.id, paneId: owner?.id, searchType },
              }),
            );
            dispatch({ ...tabActions.selectTab(tab.id), paneId: owner?.id });
          },
        });
      }
      threadItems.push(
        {
          id: "to-board",
          label: "板を開く",
          icon: <List />,
          onSelect: () => {
            // 元スレの履歴を残したまま板を見比べられるように、新しいタブで開く。
            // 既存の同一板タブがあっても比較用の新規タブを作るため、重複排除を無効にする。
            dispatch(tabActions.openInNewTabForce(createBoardPage(boardUrl), { focus: true }));
          },
        },
        {
          id: "open-in-browser",
          label: "ブラウザで開く",
          icon: <ExternalLink />,
          onSelect: () => {
            // 別窓のタブから実行しても、その窓を起点に外部ページを開く。
            viewWindow.open(threadPage.threadUrl, "_blank", "noopener,noreferrer");
          },
        },
      );
      deleteItems.push({
        id: "delete-thread-log",
        label: "スレログと閲覧履歴を削除してタブを閉じる",
        icon: <Trash2 />,
        danger: true,
        disabled: tab.pinned,
        onSelect: () => {
          void deleteThreadLogAndCloseTab({
            threadUrl: threadPage.threadUrl,
            closeTab: () => runTabCommand(TAB_COMMAND_IDS.CLOSE),
            clearCachedReadState: clearCachedThreadReadState,
            toast,
          });
        },
      });
    }

    // 変更理由: 閉じたタブの復元は使用頻度が低く、閉じる操作の近くに履歴が並ぶと誤操作しやすいため、
    // 「閉じたタブを開く」とその履歴は下部へまとめる。
    const reopenItems: ContextMenuItem[] = [
      {
        id: "reopen",
        label: "閉じたタブを開く",
        disabled: !hasClosedTabs,
        submenu: closedTabMenuItems(state.closedTabs, dispatch, (text) =>
          runTargetCommand({ id: "clipboard.copy-text", args: { text } }),
        ),
        // 変更理由: 外部ブラウザで開く操作と混同しないよう、タブ復元らしい巻き戻しアイコンにする。
        icon: <RotateCcw />,
      },
    ];

    // 変更理由: 操作を追加順に並べると目的の項目を探しにくいため、閉じる・スレ・タブ・復元の順にまとめる。
    // ログの削除は取り消せないので、ほかの操作と押し間違えないよう最下部へ離す。
    return joinMenuSections([closeItems, threadItems, tabItems, reopenItems, deleteItems]);
  }, [
    currentPage,
    dispatch,
    hasClosedTabs,
    state.closedTabs,
    state.tabs,
    bookmarkRevision,
    tabIsDetached,
    isThread,
    stateRef,
    bottomPanel,
    toast,
    viewWindow,
    tab.id,
    tab.pinned,
    detachTab,
    reattachTab,
    runTargetCommand,
    runTabCommand,
  ]);

  return <ContextMenu x={position.x} y={position.y} items={items} onClose={onClose} />;
};

// スレッドURLから板URLを導出（types.ts の threadUrlToBoardUrl と同等）
function deriveBoardUrl(threadUrl: string): string {
  // 変更理由: コンテキストメニューだけ判定がズレると「板を開く」の遷移先が不一致になる。
  return getBoardUrlFromThreadUrl(threadUrl);
}
