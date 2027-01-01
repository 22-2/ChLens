import {
  TAB_ACTION_TYPES,
  type TabAction,
  type TabStoreState,
} from "src/view/browser/state/tabs/tab-store-types";
import type { Page, PageType, TabViewState } from "src/view/browser/types";

type ActionOf<Type extends TabAction["type"]> = Extract<TabAction, { type: Type }>;
type PayloadOf<Type extends TabAction["type"]> = Omit<ActionOf<Type>, "type">;

export interface TabActionCreators {
  addTab(options?: PayloadOf<"ADD_TAB">): ActionOf<"ADD_TAB">;
  openInNewTab(
    page: Page,
    options?: Omit<PayloadOf<"OPEN_IN_NEW_TAB">, "page">,
  ): ActionOf<"OPEN_IN_NEW_TAB">;
  openInNewTabForce(
    page: Page,
    options?: Omit<PayloadOf<"OPEN_IN_NEW_TAB_FORCE">, "page">,
  ): ActionOf<"OPEN_IN_NEW_TAB_FORCE">;
  closeTab(tabId: string, options?: Omit<PayloadOf<"CLOSE_TAB">, "tabId">): ActionOf<"CLOSE_TAB">;
  closeOtherTabs(tabId: string): ActionOf<"CLOSE_OTHER_TABS">;
  closeRightTabs(tabId: string): ActionOf<"CLOSE_RIGHT_TABS">;
  closeAllTabs(): ActionOf<"CLOSE_ALL_TABS">;
  reopenClosedTab(tabId?: string): ActionOf<"REOPEN_CLOSED_TAB">;
  togglePin(tabId: string): ActionOf<"TOGGLE_PIN">;
  moveTab(dragTabId: string, toIndex: number): ActionOf<"MOVE_TAB">;
  selectTab(
    tabId: string,
    options?: Omit<PayloadOf<"SELECT_TAB">, "tabId">,
  ): ActionOf<"SELECT_TAB">;
  navigate(page: Page): ActionOf<"NAVIGATE">;
  navigateTab(tabId: string, page: Page): ActionOf<"NAVIGATE_TAB">;
  goBack(): ActionOf<"GO_BACK">;
  goForward(): ActionOf<"GO_FORWARD">;
  goToHistoryIndex(index: number): ActionOf<"GO_TO_HISTORY_INDEX">;
  updateTabViewState(
    tabId: string,
    pageKey: string,
    patch: Partial<TabViewState>,
  ): ActionOf<"UPDATE_TAB_VIEW_STATE">;
  consumeInitialResNum(
    tabId: string,
    threadUrl: string,
    resNum: number,
  ): ActionOf<"CONSUME_INITIAL_RES_NUM">;
  updateTitle(title: string): ActionOf<"UPDATE_TITLE">;
  updateTitleForTab(
    tabId: string,
    title: string,
    boardUrl?: string,
  ): ActionOf<"UPDATE_TITLE_FOR_TAB">;
  reload(onlyPageType?: PageType): ActionOf<"RELOAD">;
  followNextThread(
    page: Extract<Page, { type: "thread" }>,
    options?: Omit<PayloadOf<"FOLLOW_NEXT_THREAD">, "page">,
  ): ActionOf<"FOLLOW_NEXT_THREAD">;
  setAutoRefreshEnabled(enabled: boolean, pageKey?: string): ActionOf<"SET_AUTO_REFRESH_ENABLED">;
  setAutoRefreshStoppedPageKey(
    pageKey: string | null,
  ): ActionOf<"SET_AUTO_REFRESH_STOPPED_PAGE_KEY">;
  startNextThreadWait(pageKey: string): ActionOf<"START_NEXT_THREAD_WAIT">;
  splitPane(): ActionOf<"SPLIT_PANE">;
  openInRightPane(tabId: string): ActionOf<"OPEN_IN_RIGHT_PANE">;
  closePane(): ActionOf<"CLOSE_PANE">;
  swapPaneTabs(): ActionOf<"SWAP_PANE_TABS">;
  setActivePane(): ActionOf<"SET_ACTIVE_PANE">;
  transferTab(tabId: string, to: ActionOf<"TRANSFER_TAB">["to"]): ActionOf<"TRANSFER_TAB">;
  restore(state: TabStoreState): ActionOf<"RESTORE">;
}

/**
 * TabStoreへ渡すアクションを生成する。
 *
 * 変更理由: UIごとにアクションの文字列と引数を組み立てると、別窓向けの
 * dispatchへ移行する際に対象タブの指定を取り違えやすいため、生成責務を
 * 一つのAPIへ集約している。アクションオブジェクト自体は毎回新しく生成する。
 */
export const tabActions: TabActionCreators = {
  addTab: (options = {}) => ({ type: TAB_ACTION_TYPES.ADD_TAB, ...options }),
  openInNewTab: (page, options = {}) => ({
    type: TAB_ACTION_TYPES.OPEN_IN_NEW_TAB,
    page,
    ...options,
  }),
  openInNewTabForce: (page, options = {}) => ({
    type: TAB_ACTION_TYPES.OPEN_IN_NEW_TAB_FORCE,
    page,
    ...options,
  }),
  closeTab: (tabId, options = {}) => ({ type: TAB_ACTION_TYPES.CLOSE_TAB, tabId, ...options }),
  closeOtherTabs: (tabId) => ({ type: TAB_ACTION_TYPES.CLOSE_OTHER_TABS, tabId }),
  closeRightTabs: (tabId) => ({ type: TAB_ACTION_TYPES.CLOSE_RIGHT_TABS, tabId }),
  closeAllTabs: () => ({ type: TAB_ACTION_TYPES.CLOSE_ALL_TABS }),
  reopenClosedTab: (tabId) =>
    tabId === undefined
      ? { type: TAB_ACTION_TYPES.REOPEN_CLOSED_TAB }
      : { type: TAB_ACTION_TYPES.REOPEN_CLOSED_TAB, tabId },
  togglePin: (tabId) => ({ type: TAB_ACTION_TYPES.TOGGLE_PIN, tabId }),
  moveTab: (dragTabId, toIndex) => ({ type: TAB_ACTION_TYPES.MOVE_TAB, dragTabId, toIndex }),
  selectTab: (tabId, options = {}) => ({ type: TAB_ACTION_TYPES.SELECT_TAB, tabId, ...options }),
  navigate: (page) => ({ type: TAB_ACTION_TYPES.NAVIGATE, page }),
  navigateTab: (tabId, page) => ({ type: TAB_ACTION_TYPES.NAVIGATE_TAB, tabId, page }),
  goBack: () => ({ type: TAB_ACTION_TYPES.GO_BACK }),
  goForward: () => ({ type: TAB_ACTION_TYPES.GO_FORWARD }),
  goToHistoryIndex: (index) => ({ type: TAB_ACTION_TYPES.GO_TO_HISTORY_INDEX, index }),
  updateTabViewState: (tabId, pageKey, patch) => ({
    type: TAB_ACTION_TYPES.UPDATE_TAB_VIEW_STATE,
    tabId,
    pageKey,
    patch,
  }),
  consumeInitialResNum: (tabId, threadUrl, resNum) => ({
    type: TAB_ACTION_TYPES.CONSUME_INITIAL_RES_NUM,
    tabId,
    threadUrl,
    resNum,
  }),
  updateTitle: (title) => ({ type: TAB_ACTION_TYPES.UPDATE_TITLE, title }),
  updateTitleForTab: (tabId, title, boardUrl) => ({
    type: TAB_ACTION_TYPES.UPDATE_TITLE_FOR_TAB,
    tabId,
    title,
    ...(boardUrl === undefined ? {} : { boardUrl }),
  }),
  reload: (onlyPageType) => ({
    type: TAB_ACTION_TYPES.RELOAD,
    ...(onlyPageType === undefined ? {} : { onlyPageType }),
  }),
  followNextThread: (page, options = {}) => ({
    type: TAB_ACTION_TYPES.FOLLOW_NEXT_THREAD,
    page,
    ...options,
  }),
  setAutoRefreshEnabled: (enabled, pageKey) => ({
    type: TAB_ACTION_TYPES.SET_AUTO_REFRESH_ENABLED,
    enabled,
    ...(pageKey === undefined ? {} : { pageKey }),
  }),
  setAutoRefreshStoppedPageKey: (pageKey) => ({
    type: TAB_ACTION_TYPES.SET_AUTO_REFRESH_STOPPED_PAGE_KEY,
    pageKey,
  }),
  startNextThreadWait: (pageKey) => ({
    type: TAB_ACTION_TYPES.START_NEXT_THREAD_WAIT,
    pageKey,
  }),
  splitPane: () => ({ type: TAB_ACTION_TYPES.SPLIT_PANE }),
  openInRightPane: (tabId) => ({ type: TAB_ACTION_TYPES.OPEN_IN_RIGHT_PANE, tabId }),
  closePane: () => ({ type: TAB_ACTION_TYPES.CLOSE_PANE }),
  swapPaneTabs: () => ({ type: TAB_ACTION_TYPES.SWAP_PANE_TABS }),
  setActivePane: () => ({ type: TAB_ACTION_TYPES.SET_ACTIVE_PANE }),
  transferTab: (tabId, to) => ({ type: TAB_ACTION_TYPES.TRANSFER_TAB, tabId, to }),
  restore: (state) => ({ type: TAB_ACTION_TYPES.RESTORE, state }),
};
