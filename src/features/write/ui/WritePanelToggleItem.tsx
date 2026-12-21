import { PenLine, SquarePen } from "lucide-react";
import { canCreateThread } from "packages/chlib/src/index";
import React from "react";
import {
  getArchiveReplayThreadCapabilities,
  useArchiveReplayPositionStore,
} from "src/features/archive-replay/browser/position-store";
import { useWriteSessionControls } from "src/features/write/browser/use-write-session";
import { STATUS_BAR_PRIORITY } from "src/view/browser/components/status-bar-priority";
import { StatusBarItem } from "src/view/browser/components/StatusBar";
import { BOTTOM_PANEL_WRITE_TAB_ID, useBottomPanel } from "src/view/browser/hooks/use-bottom-panel";
import { useTabStore } from "src/view/browser/state/tabs/use-tab-store";

export const WritePanelToggleItem: React.FC<{ mobile?: boolean }> = ({ mobile = false }) => {
  const { isOpen, activePanelTabId, togglePanel, requestWritePanelFocus } = useBottomPanel();
  const { viewPage, viewTab } = useTabStore();
  const replayPosition = useArchiveReplayPositionStore((state) => state.position);
  const threadCapabilities =
    viewPage.type === "thread"
      ? getArchiveReplayThreadCapabilities(replayPosition, viewTab.id, viewPage.threadUrl)
      : null;
  const {
    isWindowOpen,
    editorPlace,
    openWriteWindow,
    selectThread,
    requestEditorFocus,
    showSideEditor,
  } = useWriteSessionControls();

  const isDemo = typeof __CHLENS_DEMO_BUILD__ !== "undefined" && __CHLENS_DEMO_BUILD__;
  // 書き込みUIは通常スレッド専用とし、過去実況の読み取り専用ThreadViewでも出さない。
  const canWrite = !isDemo && viewPage.type === "thread" && threadCapabilities?.canWrite === true;
  // スレ一覧では同じ位置にスレ立てを出し、同じ下部パネルをタイトル欄付きで開く。
  // Android版はスレ立てを初版の範囲外にしているため出さない。
  const canCreate =
    !isDemo && !mobile && viewPage.type === "threadList" && canCreateThread(viewPage.boardUrl);
  // 利用できない画面ではボタン自体を出さず、操作できる項目だけを並べる。
  if (!canWrite && !canCreate) {
    return null;
  }
  const label = canCreate ? "スレ立て" : "書き込み";
  const panelLabel = canCreate ? "スレ立てパネルを開閉" : "書き込みパネルを開閉";

  const button = (
    <button
      type="button"
      className={mobile ? "nav-bar__btn icon-button" : "status-bar__btn"}
      aria-pressed={isOpen && activePanelTabId === BOTTOM_PANEL_WRITE_TAB_ID}
      onClick={() => {
        if (canCreate) {
          // スレ立ては表示中の板だけを対象にするため、共有書き込み窓やサイドの編集欄ではなく
          // このペインの下部パネルで開く。
          togglePanel(BOTTOM_PANEL_WRITE_TAB_ID);
          if (!isOpen || activePanelTabId !== BOTTOM_PANEL_WRITE_TAB_ID) {
            requestWritePanelFocus();
          }
          return;
        }
        if (viewPage.type !== "thread" || !canWrite) return;
        // 表示中のスレから開いた場合は、そのスレを共通書き込み窓の初期選択にする。
        selectThread(viewPage.threadUrl);
        if (isWindowOpen) {
          // 共有窓が既にある場合は下部パネルを再表示せず、同じエディタへ戻す。
          if (openWriteWindow()) {
            requestEditorFocus();
          }
          return;
        }
        if (editorPlace === "side") {
          // 編集欄をサイドパネルへ移している間は、下部パネルではなくサイドの編集欄を出す。
          showSideEditor();
          return;
        }
        // 変更理由: 書き込みは入力欄と本文を両方見渡せる既定サイズで開き、
        // スレ一覧を使った後も大きな高さがそのまま残らないようにする。
        togglePanel(BOTTOM_PANEL_WRITE_TAB_ID);
        if (!isOpen || activePanelTabId !== BOTTOM_PANEL_WRITE_TAB_ID) {
          requestWritePanelFocus();
        }
      }}
      aria-label={panelLabel}
    >
      {canCreate ? <SquarePen size={12} /> : <PenLine size={12} />}
      {!mobile && <span>{label}</span>}
    </button>
  );

  if (mobile) return button;

  return (
    <StatusBarItem
      id="write-panel-toggle"
      alignment="right"
      priority={STATUS_BAR_PRIORITY.right.writePanelToggle}
      interactive
      title={panelLabel}
    >
      {button}
    </StatusBarItem>
  );
};
