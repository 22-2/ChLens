import "@testing-library/jest-dom/vitest";

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import * as runtime from "src/app/platform/runtime";
import { BottomPanel } from "src/view/browser/shell/BottomPanel";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const mocks = vi.hoisted(() => ({
  closePanel: vi.fn(),
  canAutoScroll: false,
  isAutoScrolling: false,
  viewPage: {
    type: "thread",
    title: "スレッド",
    threadUrl: "https://example.com/test/read.cgi/software/1/",
  },
  viewTab: { id: "tab-1" },
}));

vi.mock("src/view/browser/state/tabs/use-tab-store", () => ({
  useTabStore: () => ({
    viewPage: mocks.viewPage,
    viewTab: mocks.viewTab,
  }),
}));

vi.mock("src/view/browser/hooks/use-bottom-panel", () => ({
  useBottomPanel: () => ({
    isOpen: true,
    closePanel: mocks.closePanel,
  }),
}));

vi.mock("src/features/auto-refresh/browser/use-auto-scroll-state", () => ({
  useAutoScrollState: () => ({
    canAutoScroll: mocks.canAutoScroll,
    isAutoScrolling: mocks.isAutoScrolling,
    isPaused: false,
  }),
}));

vi.mock("src/features/write/ui/WritePanelContent", () => ({
  WritePanelContent: () => <div>write panel</div>,
}));

describe("BottomPanel", () => {
  beforeEach(() => {
    mocks.closePanel.mockReset();
    mocks.canAutoScroll = false;
    mocks.isAutoScrolling = false;
    mocks.viewPage = {
      type: "thread",
      title: "スレッド",
      threadUrl: "https://example.com/test/read.cgi/software/1/",
    };
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("Androidの書き込みビューではスレ名を表示し戻る操作で閉じる", () => {
    vi.spyOn(runtime, "isTauriAndroidBuild").mockReturnValue(true);
    render(<BottomPanel />);
    expect(screen.getByText("スレッド")).toBeInTheDocument();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(mocks.closePanel).toHaveBeenCalledOnce();
  });

  it("スレッドでは書き込み欄だけをタブなしで表示し、閉じるボタンで閉じる", () => {
    render(<BottomPanel />);

    expect(screen.getByText("write panel")).toBeInTheDocument();
    expect(screen.queryByRole("tab")).not.toBeInTheDocument();
    expect(screen.queryByText("スレッド")).not.toBeInTheDocument();
    expect(mocks.closePanel).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "書き込みパネルを閉じる" }));
    expect(mocks.closePanel).toHaveBeenCalledOnce();
  });

  it("スレッド以外へ移動したらパネルを閉じて非表示にする", async () => {
    mocks.viewPage = {
      type: "boardList" as const,
      title: "ホーム",
      threadUrl: "",
    };

    render(<BottomPanel />);

    await waitFor(() => {
      expect(mocks.closePanel).toHaveBeenCalledTimes(1);
    });
    expect(screen.queryByText("write panel")).not.toBeInTheDocument();
  });

  it("スレッド以外のページでは下部パネルを閉じる", async () => {
    mocks.viewPage = {
      type: "boardList" as const,
      title: "ホーム",
      threadUrl: "",
    };

    render(<BottomPanel />);

    await waitFor(() => {
      expect(mocks.closePanel).toHaveBeenCalledTimes(1);
    });
  });

  it("自動追従有効中にパネルが開いてもスレッド末尾へ同期する", () => {
    mocks.canAutoScroll = true;

    const scrollContainer = document.createElement("div");
    scrollContainer.className = "content-area__tab-panel";
    scrollContainer.setAttribute("data-active", "true");

    let scrollTopValue = 10;
    Object.defineProperty(scrollContainer, "scrollTop", {
      configurable: true,
      get: () => scrollTopValue,
      set: (value: number) => {
        scrollTopValue = value;
      },
    });
    Object.defineProperty(scrollContainer, "scrollHeight", {
      configurable: true,
      get: () => 480,
    });

    document.body.appendChild(scrollContainer);

    render(<BottomPanel />);

    expect(scrollTopValue).toBe(480);
    scrollContainer.remove();
  });
});
