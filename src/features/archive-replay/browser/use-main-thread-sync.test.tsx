import { act, cleanup, renderHook } from "@testing-library/react";
import type { ScopedTabAction, TabStoreState } from "src/view/browser/state/tabs/use-tab-store";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import type { ArchiveReplayMainThreadRequest } from "../platform";
import {
  INITIAL_REPLAY_SCROLL_STATE,
  returnToReplayPosition,
  useArchiveReplayPositionStore,
} from "./position-store";
import { useArchiveReplayMainThreadSync } from "./use-main-thread-sync";

const mocks = vi.hoisted(() => ({
  dispatch: vi.fn(),
  subscribe: vi.fn(),
  listener: null as ((request: ArchiveReplayMainThreadRequest) => void) | null,
  stateRef: null as { current: TabStoreState } | null,
}));

vi.mock("../platform", () => ({
  subscribeArchiveReplayMainThreadRequests: mocks.subscribe,
  subscribeArchiveReplayVisibility: async () => () => {},
}));

vi.mock("src/view/browser/state/tabs/use-tab-store", () => ({
  useTabDispatch: () => mocks.dispatch,
  useTabStore: () => ({ stateRef: mocks.stateRef }),
}));

function createState(): TabStoreState {
  return {
    panes: [
      {
        id: "pane-1",
        tabs: [
          {
            id: "tab-home",
            history: [{ type: "boardList", title: "ホーム" }],
            currentIndex: 0,
            pinned: false,
            reloadKey: 0,
            autoRefreshEnabled: false,
            autoRefreshPageKey: null,
          },
        ],
        activeTabId: "tab-home",
      },
    ],
    activePaneId: "pane-1",
    windows: [{ id: "main", kind: "main" as const, activePaneId: "pane-1" }],
    closedTabs: [],
  };
}

function applyDispatch(action: ScopedTabAction): void {
  const state = mocks.stateRef?.current;
  if (!state) return;

  if (action.type === "OPEN_IN_NEW_TAB_FORCE") {
    state.panes[0]?.tabs.push({
      id: "tab-replay",
      history: [action.page],
      currentIndex: 0,
      pinned: false,
      reloadKey: 0,
      autoRefreshEnabled: false,
      autoRefreshPageKey: null,
    });
    if (action.focus && state.panes[0]) {
      state.panes[0].activeTabId = "tab-replay";
      state.activePaneId = state.panes[0].id;
    }
    return;
  }
  if (action.type === "SELECT_TAB") {
    const pane = state.panes.find((candidate) => candidate.id === action.paneId);
    if (pane) pane.activeTabId = action.tabId;
    return;
  }
  if (action.type === "NAVIGATE_TAB") {
    const pane = state.panes.find((candidate) => candidate.id === action.paneId);
    const tab = pane?.tabs.find((candidate) => candidate.id === action.tabId);
    if (tab) {
      tab.history.push(action.page);
      tab.currentIndex = tab.history.length - 1;
    }
  }
}

describe("useArchiveReplayMainThreadSync", () => {
  beforeEach(() => {
    Object.defineProperty(window, "__TAURI_INTERNALS__", {
      configurable: true,
      value: {},
    });
    mocks.dispatch.mockReset();
    mocks.subscribe.mockReset();
    mocks.listener = null;
    mocks.stateRef = { current: createState() };
    mocks.dispatch.mockImplementation(applyDispatch);
    mocks.subscribe.mockImplementation(
      async (listener: (request: ArchiveReplayMainThreadRequest) => void) => {
        mocks.listener = listener;
        return vi.fn();
      },
    );
  });

  afterEach(() => {
    cleanup();
    useArchiveReplayPositionStore.setState({ position: null, ...INITIAL_REPLAY_SCROLL_STATE });
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
  });

  it("追従停止で絞り込みを解除し、遅れて届いた旧通知を無視する", async () => {
    renderHook(() => useArchiveReplayMainThreadSync());
    await act(async () => {
      await Promise.resolve();
    });
    const request = {
      version: 1 as const,
      sessionId: "replay-1",
      generation: 1,
      threadUrl: "https://example.com/test/read.cgi/live/1/",
      responseNumber: 1,
      title: "架空の実況",
      followMode: "live" as const,
    };
    act(() => mocks.listener?.(request));
    expect(useArchiveReplayPositionStore.getState().position?.followMode).toBe("live");
    act(() => mocks.listener?.({ ...request, generation: 3, followMode: "off" }));
    expect(useArchiveReplayPositionStore.getState().position).toBeNull();
    act(() => mocks.listener?.({ ...request, generation: 2 }));
    expect(useArchiveReplayPositionStore.getState().position).toBeNull();
  });

  it("初回は専用タブを作り、同一セッションでは同じタブを遷移させる", async () => {
    renderHook(() => useArchiveReplayMainThreadSync());
    await act(async () => {
      await Promise.resolve();
    });

    const request = {
      version: 1 as const,
      sessionId: "replay-1",
      generation: 0,
      threadUrl: "https://example.com/test/read.cgi/live/1/",
      responseNumber: 1,
      title: "架空の実況1",
    };
    await act(async () => {
      mocks.listener?.(request);
    });

    expect(mocks.dispatch).toHaveBeenNthCalledWith(1, {
      type: "OPEN_IN_NEW_TAB_FORCE",
      focus: true,
      tabId: expect.any(String),
      page: {
        type: "thread",
        title: "架空の実況1",
        threadUrl: request.threadUrl,
      },
    });

    await act(async () => {
      mocks.listener?.({
        ...request,
        generation: 1,
        threadUrl: "https://example.com/test/read.cgi/live/2/",
      });
    });
    expect(mocks.dispatch).toHaveBeenNthCalledWith(2, {
      type: "NAVIGATE_TAB",
      paneId: "pane-1",
      tabId: "tab-replay",
      page: {
        type: "thread",
        title: "架空の実況1",
        threadUrl: "https://example.com/test/read.cgi/live/2/",
      },
    });

    await act(async () => {
      mocks.listener?.({
        ...request,
        generation: 0,
        threadUrl: "https://example.com/test/read.cgi/live/3/",
      });
    });
    expect(mocks.dispatch).toHaveBeenCalledTimes(2);
  });

  it("購読を作り直しても現在URLのThreadViewを再利用する", async () => {
    const first = renderHook(() => useArchiveReplayMainThreadSync());
    await act(async () => {
      await Promise.resolve();
    });

    const request = {
      version: 1 as const,
      sessionId: "replay-1",
      generation: 0,
      threadUrl: "https://example.com/test/read.cgi/live/1/",
      responseNumber: 1,
      title: "架空の実況1",
    };
    await act(async () => {
      mocks.listener?.(request);
    });
    first.unmount();

    renderHook(() => useArchiveReplayMainThreadSync());
    await act(async () => {
      await Promise.resolve();
    });
    await act(async () => {
      mocks.listener?.({ ...request, generation: 1 });
    });

    // 同一スレの位置更新ではタブ遷移を発行せず、別タブの選択も奪わない。
    expect(mocks.dispatch).toHaveBeenCalledTimes(1);
  });

  describe("自動スクロールの停止中", () => {
    const at = (seconds: number) => Date.parse("2026-09-16T23:30:00+09:00") + seconds * 1_000;
    const threadUrl = (id: number) => `https://example.com/test/read.cgi/live/${id}/`;
    let generation = 0;
    const receive = (
      thread: number,
      seconds: number,
      options: Partial<ArchiveReplayMainThreadRequest> = {},
    ) =>
      act(() =>
        mocks.listener?.({
          version: 1,
          sessionId: "replay-1",
          generation: generation++,
          threadUrl: threadUrl(thread),
          responseNumber: seconds + 1,
          title: `架空の実況${thread}`,
          playbackAt: at(seconds),
          followMode: "position",
          autoScroll: true,
          ...options,
        }),
      );
    const navigated = () =>
      mocks.dispatch.mock.calls
        .map(([action]) => action as ScopedTabAction)
        .filter((action) => action.type === "NAVIGATE_TAB")
        .map((action) => (action.page.type === "thread" ? action.page.threadUrl : null));
    const store = () => useArchiveReplayPositionStore.getState();

    beforeEach(async () => {
      generation = 0;
      renderHook(() => useArchiveReplayMainThreadSync());
      await act(async () => {
        await Promise.resolve();
      });
    });

    it("手でスクロールしている間は次のスレを開かず、戻ると開く", () => {
      receive(1, 10);
      act(() => useArchiveReplayPositionStore.setState({ scrollPaused: true }));
      receive(2, 100);
      receive(2, 101);
      expect(navigated()).toEqual([]);
      // 表示中のスレの専用画面を保ち、再生時刻だけを進める。
      expect(store().position).toMatchObject({ threadUrl: threadUrl(1), playbackAt: at(101) });
      expect(store().waitingRequest?.threadUrl).toBe(threadUrl(2));

      act(() => returnToReplayPosition());
      expect(navigated()).toEqual([threadUrl(2)]);
      expect(store()).toMatchObject({
        position: { threadUrl: threadUrl(2) },
        scrollPaused: false,
        revealRequested: true,
        waitingRequest: null,
      });
      // 戻った後は、これまでどおりスレの切り替わりに付いていく。
      act(() => useArchiveReplayPositionStore.setState({ revealRequested: false }));
      receive(3, 200);
      expect(navigated()).toEqual([threadUrl(2), threadUrl(3)]);
    });

    it("設定で無効にした間も待ち、有効に戻すと再生中のスレへ移る", () => {
      receive(1, 10, { autoScroll: false });
      receive(2, 100, { autoScroll: false });
      expect(navigated()).toEqual([]);
      receive(2, 101, { autoScroll: true });
      expect(navigated()).toEqual([threadUrl(2)]);
      expect(store().revealRequested).toBe(true);
    });

    it("スレ画面から移動したときは手のスクロールによる停止だけを解き、無効の設定は保つ", () => {
      receive(1, 10);
      act(() => useArchiveReplayPositionStore.setState({ scrollPaused: true }));
      receive(1, 50, { scroll: "resume" });
      expect(store()).toMatchObject({ scrollPaused: false, revealRequested: true });

      act(() => useArchiveReplayPositionStore.setState(INITIAL_REPLAY_SCROLL_STATE));
      receive(1, 60, { autoScroll: false });
      receive(1, 70, { autoScroll: false, scroll: "resume" });
      expect(store().revealRequested).toBe(false);
      // 「再生中のスレをアプリ本体で開く」は、無効の設定でも一度だけ表示する。
      receive(2, 100, { autoScroll: false, scroll: "reveal" });
      expect(navigated()).toEqual([threadUrl(2)]);
      expect(store().revealRequested).toBe(true);
    });

    it("ライブ再現で前のスレへ巻き戻したら、空の画面にせず切り替える", () => {
      receive(2, 100, { followMode: "live" });
      act(() => useArchiveReplayPositionStore.setState({ scrollPaused: true }));
      receive(3, 200, { followMode: "live" });
      // 待たせているスレの中での微調整では切り替えない。
      receive(3, 199, { followMode: "live" });
      expect(navigated()).toEqual([]);
      receive(1, 50, { followMode: "live" });
      expect(navigated()).toEqual([threadUrl(1)]);
    });

    it("別のログを読み込んだら、前の再生の停止状態を引き継がない", () => {
      receive(1, 10);
      act(() => useArchiveReplayPositionStore.setState({ scrollPaused: true }));
      receive(2, 0, { sessionId: "replay-2" });
      expect(navigated()).toEqual([threadUrl(2)]);
      expect(store().scrollPaused).toBe(false);
    });
  });
});
