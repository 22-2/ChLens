import { act, cleanup, renderHook } from "@testing-library/react";
import { NgStatusProvider, useNgStatus } from "src/features/ng/browser/use-ng-status";
import { useThreadVirtualList } from "src/features/thread/browser/use-thread-virtual-list";
import * as heightEstimate from "src/features/thread/domain/res-height-estimate";
import type { IRes } from "src/service-container/interfaces";
import { requestScrollToEnd } from "src/view/browser/utils/scroll-to-end-request";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

const mocks = vi.hoisted(() => ({
  configValue: "hard-ng",
  configUpdatedCallback: undefined as ((data: { key?: string }) => void) | undefined,
}));

vi.mock("src/service-container/index", () => ({
  container: {
    config: {
      get: (key: string) => (key === "display_ng" ? mocks.configValue : null),
      ready: (callback: () => void) => callback(),
    },
    message: {
      on: (_type: string, callback: (data: { key?: string }) => void) => {
        mocks.configUpdatedCallback = callback;
      },
      off: () => {},
    },
  },
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  scrollContainerRef.current = null;
  mocks.configValue = "hard-ng";
  mocks.configUpdatedCallback = undefined;
});

const responses: IRes[] = [
  { num: 1, message: "非表示の先頭レス", ng: { type: "Body" } },
  { num: 2, message: "非表示のレス", ng: { type: "Body" } },
  { num: 3, message: "通常のレス" },
].map((res) => ({ name: "名無し", mail: "", date: "2026/10/25 12:00:00", ...res }));
const scrollContainerRef: { current: HTMLElement | null } = { current: null };

function setup(initialResponses = responses) {
  return renderHook(
    ({ items }) => ({
      list: useThreadVirtualList({
        responses: items,
        replayBoundary: -1,
        scrollContainerRef,
        stickToEnd: false,
        debugKey: "virtual-list:ng-regression",
      }),
      ng: useNgStatus(),
    }),
    { initialProps: { items: initialResponses }, wrapper: NgStatusProvider },
  );
}

describe("TanStack Virtualを使ったレス一覧", () => {
  it("保存したレス位置とオフセットを同じ処理内で復元する", () => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    scrollContainerRef.current = document.createElement("div");
    const { result } = setup();
    const virtualizer = result.current.list.virtualizer;
    virtualizer.getTotalSize();
    const item = virtualizer.measurementsCache[1]!;
    const scrollToOffset = vi.spyOn(virtualizer, "scrollToOffset");
    const scrollToIndex = vi.spyOn(virtualizer, "scrollToIndex");

    act(() => {
      expect(result.current.list.scrollToResponse(2, { offset: 10, highlight: false })).toBe(true);
    });

    expect(scrollToOffset).toHaveBeenCalledWith(item.start - 10);
    expect(scrollToIndex).not.toHaveBeenCalled();
  });
  it("描画範囲の外にある再生位置の線へも、仮想リストの位置を使って移動する", () => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    const panel = document.createElement("div");
    Object.defineProperty(panel, "clientHeight", { value: 300 });
    scrollContainerRef.current = panel;
    const many = Array.from({ length: 200 }, (_, index) => ({ ...responses[2]!, num: index + 1 }));
    const { result } = renderHook(
      ({ replayBoundary }) =>
        useThreadVirtualList({
          responses: many,
          replayBoundary,
          scrollContainerRef,
          stickToEnd: false,
          debugKey: "virtual-list:replay-line",
        }),
      { initialProps: { replayBoundary: 150 }, wrapper: NgStatusProvider },
    );
    const { virtualizer } = result.current;
    virtualizer.getTotalSize();
    expect(result.current.isReplayLineInView()).toBe(false);
    const scrollToIndex = vi.spyOn(virtualizer, "scrollToIndex").mockImplementation(() => {});
    expect(result.current.scrollToReplayLine()).toBe(true);
    expect(scrollToIndex).toHaveBeenCalledWith(150, { align: "center" });
    panel.scrollTop = virtualizer.measurementsCache[150]!.start - 100;
    expect(result.current.isReplayLineInView()).toBe(true);
  });
  it("最下部への移動の依頼を、実測で高さが変わっても着く仮想リストの移動で受ける", () => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    const panel = document.createElement("div");
    scrollContainerRef.current = panel;
    const { result, unmount } = setup();
    const scrollToEnd = vi.spyOn(result.current.list.virtualizer, "scrollToEnd");

    expect(requestScrollToEnd(panel, window)).toBe(true);
    expect(scrollToEnd).toHaveBeenCalledOnce();

    // アンマウント後は受け取らず、呼び出し側が直接移動できるようにする。
    unmount();
    expect(requestScrollToEnd(panel, window)).toBe(false);
    expect(scrollToEnd).toHaveBeenCalledOnce();
  });
  it("固定ヘッダーの高さをジャンプ先の上余白に反映する", () => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    const panel = document.createElement("div");
    const header = document.createElement("div");
    header.className = "thread-page__sticky-header";
    vi.spyOn(header, "getBoundingClientRect").mockReturnValue({ height: 72 } as DOMRect);
    panel.appendChild(header);
    scrollContainerRef.current = panel;

    const { result } = setup();
    expect(result.current.list.virtualizer.options.scrollPaddingStart).toBe(72);
  });
  it("画面外から戻ったレスは以前の高さより現在の実測値を優先する", () => {
    const { result } = setup();
    const virtualizer = result.current.list.virtualizer;
    const element = document.createElement("div");
    element.dataset.index = "2";
    Object.defineProperty(element, "offsetHeight", { value: 240 });
    virtualizer.itemSizeCache.set(3, 80);
    expect(virtualizer.options.measureElement(element, undefined, virtualizer)).toBe(240);
    const entry = { borderBoxSize: [{ blockSize: 260.4 }] } as unknown as ResizeObserverEntry;
    expect(virtualizer.options.measureElement(element, entry, virtualizer)).toBe(260);
  });
  it("推定高さを再利用し、本文や表示幅が変わったら計算し直す", async () => {
    let notifyResize: ResizeObserverCallback | undefined;
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: ResizeObserverCallback) {
          notifyResize = callback;
        }
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    const panel = document.createElement("div");
    let width = 400;
    Object.defineProperty(panel, "clientWidth", { get: () => width });
    scrollContainerRef.current = panel;
    const estimate = vi.spyOn(heightEstimate, "estimateResHeight");
    const { result, rerender } = setup();
    estimate.mockClear();

    const initial = result.current.list.virtualizer.options.estimateSize(2);
    expect(result.current.list.virtualizer.options.estimateSize(2)).toBe(initial);
    expect(estimate.mock.calls.length).toBeLessThanOrEqual(1);

    const updated = responses.map((res) =>
      res.num === 3 ? { ...res, message: "あ".repeat(100) } : res,
    );
    rerender({ items: updated });
    const longHeight = result.current.list.virtualizer.options.estimateSize(2);
    expect(longHeight).toBeGreaterThan(initial);

    width = 200;
    act(() => notifyResize?.([], {} as ResizeObserver));
    await act(async () => {
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    });
    expect(result.current.list.virtualizer.options.estimateSize(2)).toBeGreaterThan(longHeight);
    estimate.mockRestore();
  });
  it("NG解除後も非表示レスが実測できるよう、推定高さを確保する", () => {
    const { result } = setup();
    const virtualizer = result.current.list.virtualizer;
    expect(virtualizer.options.estimateSize(0)).toBeGreaterThan(0);
    expect(virtualizer.options.estimateSize(2)).toBeGreaterThan(0);

    act(() => result.current.ng.setNgTemporarilyDisabled(true));

    expect(result.current.list.virtualizer.options.estimateSize(0)).toBeGreaterThan(0);
    expect(result.current.list.virtualizer.options.estimateSize(1)).toBeGreaterThan(0);
    expect(result.current.list.virtualizer.options.estimateSize(2)).toBeGreaterThan(0);
    expect(result.current.list.hasResponse(1)).toBe(true);
  });

  it("レスの並びと再生位置の線を仮想izerへ渡す", () => {
    const { result, rerender } = setup();
    rerender({ items: [...responses, { ...responses[2]!, num: 4 }] });
    expect(result.current.list.keys).toEqual([1, 2, 3, 4]);
    expect(result.current.list.virtualizer.options.count).toBe(4);
    expect(result.current.list.hasResponse(4)).toBe(true);
    expect(result.current.list.hasResponse(99)).toBe(false);
  });
});
