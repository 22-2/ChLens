import { act, cleanup, render } from "@testing-library/react";
import {
  CommentOverlayScreenBridge,
  readThreadScreen,
} from "src/features/comment-overlay/ui/CommentOverlayScreenBridge";
import type { Page, Pane, Tab } from "src/view/browser/types";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

const mocks = vi.hoisted(() => ({
  panes: [] as unknown[],
  updateScreen: vi.fn(),
}));

vi.mock("src/features/comment-overlay/application", () => ({
  commentOverlayController: { updateScreen: mocks.updateScreen },
}));
vi.mock("src/view/browser/state/tabs/use-tab-store", () => ({
  useAllPanes: () => ({ panes: mocks.panes, activePaneId: "pane-1" }),
}));

const threadUrl = (id: number) => `https://example.com/test/read.cgi/board/${id}/`;
const thread = (id: number): Page => ({
  type: "thread",
  title: `スレ${id}`,
  threadUrl: threadUrl(id),
});
const home: Page = { type: "home", title: "ホーム" };

function createPane(id: string, pages: Page[], activeIndex: number): Pane {
  const tabs = pages.map(
    (page, index) =>
      ({ id: `${id}-tab-${index}`, history: [page], currentIndex: 0, pinned: false }) as Tab,
  );
  return { id, tabs, activeTabId: tabs[activeIndex].id };
}

describe("コメント実況へ伝える画面の状態", () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("分割表示では、どのペインで選択中のスレも見えているとみなす", () => {
    const screen = readThreadScreen([
      createPane("left", [thread(1), thread(2)], 0),
      createPane("right", [home, thread(3)], 1),
    ]);

    expect([...screen.visibleThreadUrls]).toEqual([threadUrl(1), threadUrl(3)]);
    expect([...screen.openThreadUrls]).toEqual([threadUrl(1), threadUrl(2), threadUrl(3)]);
  });

  it("履歴に残るだけのスレは、開いているとみなさない", () => {
    const pane = createPane("left", [home], 0);
    pane.tabs[0].history = [thread(1), home];
    pane.tabs[0].currentIndex = 1;

    expect(readThreadScreen([pane]).openThreadUrls.size).toBe(0);
  });

  it("タブの状態が変わるたびに伝える", () => {
    mocks.panes = [createPane("left", [thread(1), thread(2)], 0)];
    const { rerender } = render(<CommentOverlayScreenBridge />);
    mocks.panes = [createPane("left", [thread(1), thread(2)], 1)];
    act(() => rerender(<CommentOverlayScreenBridge />));

    expect(mocks.updateScreen).toHaveBeenCalledTimes(2);
    expect([...mocks.updateScreen.mock.lastCall![0].visibleThreadUrls]).toEqual([threadUrl(2)]);
  });
});
