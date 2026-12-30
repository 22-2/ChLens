import "@testing-library/jest-dom/vitest";

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { StatusBar, StatusBarProvider } from "src/view/browser/components/StatusBar";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import {
  type ArchiveReplayPosition,
  INITIAL_REPLAY_SCROLL_STATE,
  useArchiveReplayPositionStore,
} from "../browser/position-store";
import { ReplayScrollStatusItem } from "./ReplayScrollStatusItem";

const mocks = vi.hoisted(() => ({ viewTab: { id: "tab-replay" } }));

vi.mock("src/view/browser/state/tabs/use-tab-store", () => ({
  useTabStore: () => ({ viewTab: mocks.viewTab }),
}));

const position: ArchiveReplayPosition = {
  version: 1,
  sessionId: "replay-1",
  generation: 1,
  threadUrl: "https://example.com/test/read.cgi/live/1/",
  responseNumber: 1,
  title: "架空の実況",
  followMode: "position",
  tabId: "tab-replay",
};

function renderItem() {
  return render(
    <StatusBarProvider>
      <ReplayScrollStatusItem />
      <StatusBar />
    </StatusBarProvider>,
  );
}

afterEach(() => {
  cleanup();
  mocks.viewTab = { id: "tab-replay" };
  useArchiveReplayPositionStore.setState({
    position: null,
    windowVisible: false,
    ...INITIAL_REPLAY_SCROLL_STATE,
  });
});

describe("過去実況の自動スクロールの状態表示", () => {
  it("止まっている間だけ戻るボタンを出し、押すと停止を解いて表示を求める", () => {
    useArchiveReplayPositionStore.setState({ position, windowVisible: true });
    renderItem();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    act(() => useArchiveReplayPositionStore.setState({ scrollPaused: true }));
    fireEvent.click(screen.getByRole("button", { name: "再生位置へ戻る" }));
    expect(useArchiveReplayPositionStore.getState()).toMatchObject({
      scrollPaused: false,
      revealRequested: true,
    });
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("再生が別のスレへ進んでいたら、スレが切り替わることを示す", () => {
    useArchiveReplayPositionStore.setState({
      position: { ...position, autoScroll: false },
      windowVisible: true,
      waitingRequest: { ...position, threadUrl: "https://example.com/test/read.cgi/live/2/" },
    });
    renderItem();
    expect(screen.getByRole("button", { name: "再生中のスレへ移動" })).toBeInTheDocument();
  });

  it("専用タブ以外を見ているときは出さない", () => {
    mocks.viewTab = { id: "tab-other" };
    useArchiveReplayPositionStore.setState({ position, windowVisible: true, scrollPaused: true });
    renderItem();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});
