import "@testing-library/jest-dom/vitest";

import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import React from "react";
import {
  manualPauseKey,
  useManualPauseStore,
} from "src/features/auto-refresh/browser/manual-pause-store";
import {
  AutoScrollPaneStatesProvider,
  AutoScrollStateProvider,
  useSetAutoScrollState,
} from "src/features/auto-refresh/browser/use-auto-scroll-state";
import { SharedTabBar } from "src/features/tabs/ui/SharedTabBar";
import { setupTestPageTypes } from "src/test-support/page-types-test-setup";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

vi.mock("src/view/browser/state/tabs/use-tab-store", async () => {
  const { createContext, useContext } = await import("react");
  const PaneContext = createContext("first");
  const panes = ["first", "second"].map((id) => {
    const url = `https://example.com/test/read.cgi/${id}/1/`;
    return {
      id,
      activeTabId: `tab-${id}`,
      tabs: [
        {
          id: `tab-${id}`,
          history: [{ type: "thread", title: id, threadUrl: url }],
          currentIndex: 0,
          pinned: false,
          reloadKey: 0,
          autoRefreshEnabled: true,
          autoRefreshPageKey: `thread:${url}`,
        },
      ],
    };
  });
  return {
    PaneProvider: ({ paneId, children }: { paneId: string; children: React.ReactNode }) => (
      <PaneContext.Provider value={paneId}>{children}</PaneContext.Provider>
    ),
    useWindowPanes: () => ({ panes, activePaneId: "first" }),
    useTabStore: () => {
      const paneId = useContext(PaneContext);
      const pane = panes.find((item) => item.id === paneId)!;
      return {
        paneId,
        state: { tabs: pane.tabs, selectedTabId: pane.activeTabId, closedTabs: [] },
        stateRef: { current: { panes, activePaneId: "first" } },
        dispatch: vi.fn(),
      };
    },
  };
});
const layout = vi.hoisted(() => ({ collapsed: false }));
vi.mock("src/features/tabs/browser/use-tab-bar-orientation", () => ({
  TAB_BAR_ORIENTATION_CONFIG_KEY: "orientation",
  useVerticalTabBarLayout: () => ({
    collapsed: layout.collapsed,
    width: 208,
    setCollapsed: vi.fn(),
    setWidth: vi.fn(),
  }),
}));
vi.mock("src/features/tabs/browser/use-tab-command-runner", () => ({
  useTabCommandRunner: () => vi.fn(),
}));
vi.mock("src/features/tabs/ui/TabContextMenu", () => ({ TabContextMenu: () => null }));
vi.mock("@dnd-kit/react", () => ({
  PointerSensor: class {},
  KeyboardSensor: class {},
  DragDropProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  DragOverlay: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock("@dnd-kit/react/sortable", () => ({
  useSortable: () => ({
    ref: vi.fn(),
    isDragSource: false,
    isDropTarget: false,
    isDragging: false,
    isDropping: false,
  }),
  isSortableOperation: () => false,
}));

function Controls({ paneId }: { paneId: string }) {
  const setState = useSetAutoScrollState();
  return (
    <>
      <button
        onClick={() => setState({ canAutoScroll: true, isAutoScrolling: false, isPaused: false })}
      >
        {paneId} 追従
      </button>
      <button
        onClick={() => setState({ canAutoScroll: false, isAutoScrolling: false, isPaused: false })}
      >
        {paneId} 待機
      </button>
    </>
  );
}

afterEach(() => {
  cleanup();
  layout.collapsed = false;
  useManualPauseStore.setState({ paused: {} });
});

describe("共通タブバーの実況表示", () => {
  const PLAYING_URL = "https://example.com/test/read.cgi/second/1/";
  const getCommentPlayback = (threadUrl: string) => (threadUrl === PLAYING_URL ? "playing" : null);
  const getTab = (title: string) => screen.getByRole("tab", { name: new RegExp(title) });
  const queryPlayingMark = (title: string) =>
    within(getTab(title)).queryByRole("img", { name: "コメントを画面に流しています" });

  it.each([
    { name: "広い表示", collapsed: false },
    { name: "簡易表示", collapsed: true },
  ])("実況中のスレのタブだけ、自動更新の印を実況の印に替える: $name", ({ collapsed }) => {
    layout.collapsed = collapsed;
    // どちらのペインも追従していないため、従来は両方が待機中の印になる。
    render(
      <AutoScrollPaneStatesProvider>
        <SharedTabBar orientation="vertical" getCommentPlayback={getCommentPlayback} />
      </AutoScrollPaneStatesProvider>,
    );

    expect(queryPlayingMark("second")).toBeInTheDocument();
    expect(within(getTab("second")).queryByTitle(/^自動更新/)).not.toBeInTheDocument();
    expect(queryPlayingMark("first")).not.toBeInTheDocument();
    expect(within(getTab("first")).getByTitle("自動更新: 待機中")).toBeInTheDocument();
  });

  it("タブを離れて止まっている実況は、流している間とは別の印にする", () => {
    render(
      <AutoScrollPaneStatesProvider>
        <SharedTabBar
          orientation="vertical"
          getCommentPlayback={(threadUrl) => (threadUrl === PLAYING_URL ? "paused" : null)}
        />
      </AutoScrollPaneStatesProvider>,
    );

    expect(queryPlayingMark("second")).not.toBeInTheDocument();
    expect(
      within(getTab("second")).getByRole("img", { name: /^実況を一時停止しています/ }),
    ).toBeInTheDocument();
    expect(within(getTab("second")).queryByTitle(/^自動更新/)).not.toBeInTheDocument();
  });

  it("実況中のスレを手動で一時停止すると、待機中の印へ戻す", () => {
    render(
      <AutoScrollPaneStatesProvider>
        <SharedTabBar orientation="vertical" getCommentPlayback={getCommentPlayback} />
      </AutoScrollPaneStatesProvider>,
    );

    act(() => {
      useManualPauseStore.getState().setPaused(manualPauseKey("tab-second", PLAYING_URL), true);
    });

    expect(queryPlayingMark("second")).not.toBeInTheDocument();
    expect(within(getTab("second")).getByTitle("自動更新: 待機中")).toBeInTheDocument();
  });
});

describe("共通タブバーの自動更新表示", () => {
  it("各ペインの追従開始と待機をそれぞれのタブへ反映する", () => {
    const { container } = render(
      <AutoScrollPaneStatesProvider>
        <SharedTabBar orientation="vertical" />
        <AutoScrollStateProvider paneId="first">
          <Controls paneId="first" />
        </AutoScrollStateProvider>
        <AutoScrollStateProvider paneId="second">
          <Controls paneId="second" />
        </AutoScrollStateProvider>
      </AutoScrollPaneStatesProvider>,
    );
    const indicator = (paneId: string) =>
      container.querySelector(`[data-tab-id="tab-${paneId}"] .tab__auto-refresh-indicator`);
    expect(indicator("first")).toHaveAttribute("title", "自動更新: 待機中");
    expect(indicator("second")).toHaveAttribute("title", "自動更新: 待機中");
    fireEvent.click(screen.getByRole("button", { name: "first 追従" }));
    expect(indicator("first")).toHaveAttribute("title", "自動更新: 動作中");
    expect(indicator("second")).toHaveAttribute("title", "自動更新: 待機中");
    fireEvent.click(screen.getByRole("button", { name: "second 追従" }));
    fireEvent.click(screen.getByRole("button", { name: "first 待機" }));
    expect(indicator("first")).toHaveAttribute("title", "自動更新: 待機中");
    expect(indicator("second")).toHaveAttribute("title", "自動更新: 動作中");
    fireEvent.click(screen.getByRole("button", { name: "second 待機" }));
    expect(indicator("second")).toHaveAttribute("title", "自動更新: 待機中");
  });
});

setupTestPageTypes();
