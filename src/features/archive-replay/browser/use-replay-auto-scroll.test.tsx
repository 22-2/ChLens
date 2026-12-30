import { act, cleanup, fireEvent, renderHook } from "@testing-library/react";
import { SCROLL_JUMP_EVENT } from "src/view/browser/utils/scroll-jump-event";
import { SCROLL_TO_END_REQUEST_EVENT } from "src/view/browser/utils/scroll-to-end-request";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import {
  type ArchiveReplayPosition,
  INITIAL_REPLAY_SCROLL_STATE,
  returnToReplayPosition,
  useArchiveReplayPositionStore,
} from "./position-store";
import { useReplayAutoScroll } from "./use-replay-auto-scroll";

const position = (options: Partial<ArchiveReplayPosition> = {}): ArchiveReplayPosition => ({
  version: 1,
  sessionId: "replay-1",
  generation: 1,
  threadUrl: "https://example.com/test/read.cgi/live/1/",
  responseNumber: 1,
  title: "架空の実況",
  followMode: "position",
  autoScroll: true,
  tabId: "tab-replay",
  ...options,
});

describe("再生位置への自動スクロール", () => {
  let container: HTMLDivElement;
  let lineInView = true;
  const scrollToLine = vi.fn();
  const scrollToEnd = vi.fn();
  const paused = () => useArchiveReplayPositionStore.getState().scrollPaused;
  // 描画後の1フレームと、操作によるスクロールとみなす時間を過ぎるまで進める。
  const nextFrame = () =>
    act(() => {
      vi.advanceTimersByTime(20);
    });
  const settle = () =>
    act(() => {
      vi.advanceTimersByTime(500);
    });

  beforeEach(() => {
    vi.useFakeTimers();
    lineInView = true;
    scrollToLine.mockReset();
    scrollToEnd.mockReset();
    container = document.createElement("div");
    document.body.appendChild(container);
    container.addEventListener(SCROLL_TO_END_REQUEST_EVENT, scrollToEnd);
    useArchiveReplayPositionStore.setState(INITIAL_REPLAY_SCROLL_STATE);
  });
  afterEach(() => {
    cleanup();
    container.remove();
    vi.useRealTimers();
    useArchiveReplayPositionStore.setState(INITIAL_REPLAY_SCROLL_STATE);
  });

  const setup = (initial: Partial<Parameters<typeof useReplayAutoScroll>[0]> = {}) => {
    const base = {
      position: position(),
      ready: true,
      suspended: false,
      boundary: 1,
      isAtLiveEdge: false,
      scrollContainerRef: { current: container },
      scrollToLine,
      isLineInView: () => lineInView,
      ...initial,
    };
    const hook = renderHook((props) => useReplayAutoScroll(props), { initialProps: base });
    return {
      update: (next: Partial<typeof base>) => {
        Object.assign(base, next);
        hook.rerender({ ...base });
      },
    };
  };

  it("線がレスをまたいだときだけ動かし、秒だけの更新では動かさない", () => {
    const { update } = setup();
    nextFrame();
    expect(scrollToLine).toHaveBeenCalledTimes(1);
    update({ position: position({ playbackAt: 1_000 }) });
    nextFrame();
    expect(scrollToLine).toHaveBeenCalledTimes(1);
    update({ boundary: 2 });
    nextFrame();
    expect(scrollToLine).toHaveBeenCalledTimes(2);
  });

  it("ホイールで画面を動かすと止まり、「再生位置へ戻る」で再開する", () => {
    const { update } = setup();
    settle();
    fireEvent.wheel(container, { deltaY: 100 });
    expect(paused()).toBe(false);
    fireEvent.scroll(container);
    expect(paused()).toBe(true);
    update({ boundary: 5 });
    settle();
    expect(scrollToLine).toHaveBeenCalledTimes(1);

    act(() => returnToReplayPosition());
    nextFrame();
    expect(scrollToLine).toHaveBeenCalled();
    expect(useArchiveReplayPositionStore.getState().revealRequested).toBe(false);
    scrollToLine.mockClear();
    settle();
    update({ boundary: 6 });
    nextFrame();
    expect(scrollToLine).toHaveBeenCalledTimes(1);
  });

  it("流れの速いスレで動かし始めた直後にレスが増えても、線へ引き戻さない", () => {
    const { update } = setup();
    settle();
    fireEvent.wheel(container, { deltaY: 100 });
    update({ boundary: 2 });
    nextFrame();
    expect(scrollToLine).toHaveBeenCalledTimes(1);
    expect(paused()).toBe(true);
  });

  it("自動スクロールや高さの補正、ポップアップの中のホイールでは止めない", () => {
    setup();
    fireEvent.scroll(container);
    lineInView = false;
    fireEvent.scroll(container);
    expect(paused()).toBe(false);
    const popup = document.createElement("div");
    popup.dataset.popup = "true";
    container.appendChild(popup);
    fireEvent.wheel(popup, { deltaY: 100 });
    fireEvent.scroll(container);
    expect(paused()).toBe(false);
  });

  it("ミニマップなどの操作で線が画面から外れたら止める", () => {
    setup();
    settle();
    fireEvent.click(document.body);
    fireEvent.scroll(container);
    // 線が見えている間は、画面を動かす操作とみなさない。
    expect(paused()).toBe(false);
    lineInView = false;
    fireEvent.scroll(container);
    expect(paused()).toBe(true);
  });

  it("キー操作とジェスチャーでも止める", () => {
    setup();
    settle();
    fireEvent.keyDown(document.body, { key: "PageDown" });
    fireEvent.scroll(container);
    expect(paused()).toBe(true);

    act(() => returnToReplayPosition());
    settle();
    expect(paused()).toBe(false);
    fireEvent(container, new Event(SCROLL_JUMP_EVENT));
    expect(paused()).toBe(true);
  });

  it("設定で無効にした間は動かさず、表示の要求には一度だけ応える", () => {
    const { update } = setup({ position: position({ autoScroll: false }) });
    settle();
    update({ boundary: 2 });
    settle();
    expect(scrollToLine).not.toHaveBeenCalled();
    act(() => returnToReplayPosition());
    settle();
    expect(scrollToLine).toHaveBeenCalledTimes(1);
    update({ boundary: 3 });
    settle();
    expect(scrollToLine).toHaveBeenCalledTimes(1);
  });

  it("ポップアップを読む間は待ち、閉じたら現在の線へ動かす", () => {
    const { update } = setup({ suspended: true });
    update({ boundary: 2 });
    settle();
    expect(scrollToLine).not.toHaveBeenCalled();
    update({ suspended: false });
    nextFrame();
    expect(scrollToLine).toHaveBeenCalledTimes(1);
  });

  describe("ライブ再現", () => {
    const live = position({ followMode: "live" });

    it("末尾から離れたら止め、末尾まで戻ったら再開する", () => {
      const { update } = setup({ position: live, isAtLiveEdge: true });
      expect(paused()).toBe(false);
      update({ isAtLiveEdge: false });
      expect(paused()).toBe(true);
      update({ isAtLiveEdge: true });
      expect(paused()).toBe(false);
      expect(scrollToLine).not.toHaveBeenCalled();
    });

    it("スレの読み込みで末尾の判定が外れても、止めたとは数えない", () => {
      const { update } = setup({ position: live, isAtLiveEdge: true });
      update({ ready: false, isAtLiveEdge: false });
      update({ ready: true });
      expect(paused()).toBe(false);
    });

    it("「再生位置へ戻る」で末尾へ動かす", () => {
      setup({ position: live });
      act(() => returnToReplayPosition());
      nextFrame();
      expect(scrollToEnd).toHaveBeenCalledTimes(1);
    });

    it("ポップアップを読む間に末尾から離れたら、閉じたときに追いつく", () => {
      const { update } = setup({ position: live, isAtLiveEdge: true });
      update({ suspended: true });
      update({ isAtLiveEdge: false });
      expect(paused()).toBe(false);
      update({ suspended: false });
      nextFrame();
      expect(paused()).toBe(false);
      expect(scrollToEnd).toHaveBeenCalledTimes(1);
    });
  });
});
