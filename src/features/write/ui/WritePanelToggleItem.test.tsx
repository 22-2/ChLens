import "@testing-library/jest-dom/vitest";

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const mocks = vi.hoisted(() => ({
  page: { type: "thread", threadUrl: "https://example.com/test/read.cgi/board/1000000000/" },
  canWrite: true,
  selectThread: vi.fn(),
  togglePanel: vi.fn(),
  requestWritePanelFocus: vi.fn(),
}));

vi.mock("src/features/archive-replay/browser/position-store", () => ({
  useArchiveReplayPositionStore: () => null,
  getArchiveReplayThreadCapabilities: () => ({ canWrite: mocks.canWrite }),
}));
vi.mock("src/features/write/browser/use-write-session", () => ({
  useWriteSessionControls: () => ({
    isWindowOpen: false,
    editorPlace: "bottom",
    selectThread: mocks.selectThread,
  }),
}));
vi.mock("src/view/browser/hooks/use-bottom-panel", () => ({
  BOTTOM_PANEL_WRITE_TAB_ID: "write",
  useBottomPanel: () => ({
    isOpen: false,
    togglePanel: mocks.togglePanel,
    requestWritePanelFocus: mocks.requestWritePanelFocus,
  }),
}));
vi.mock("src/view/browser/state/tabs/use-tab-store", () => ({
  useTabStore: () => ({ viewPage: mocks.page, viewTab: { id: "tab-1" } }),
}));

import { WritePanelToggleItem } from "src/features/write/ui/WritePanelToggleItem";

describe("Androidの書き込みボタン", () => {
  beforeEach(() => {
    mocks.page.type = "thread";
    mocks.canWrite = true;
    vi.clearAllMocks();
  });
  afterEach(cleanup);

  it("書き込み可能なスレッドでは現在のスレッドを選んで入力欄を開く", () => {
    render(<WritePanelToggleItem mobile />);
    fireEvent.click(screen.getByRole("button", { name: "書き込みパネルを開閉" }));
    expect(mocks.selectThread).toHaveBeenCalledWith(mocks.page.threadUrl);
    expect(mocks.togglePanel).toHaveBeenCalledWith("write");
    expect(mocks.requestWritePanelFocus).toHaveBeenCalledOnce();
  });

  it("スレッド以外や書き込み不可のスレッドではボタンを表示しない", () => {
    mocks.page.type = "settings";
    const { rerender } = render(<WritePanelToggleItem mobile />);
    expect(screen.queryByRole("button", { name: "書き込みパネルを開閉" })).not.toBeInTheDocument();
    mocks.page.type = "thread";
    mocks.canWrite = false;
    rerender(<WritePanelToggleItem mobile />);
    expect(screen.queryByRole("button", { name: "書き込みパネルを開閉" })).not.toBeInTheDocument();
  });
});
