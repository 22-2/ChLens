import "@testing-library/jest-dom/vitest";

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useMobileHistoryGesture } from "src/view/browser/shell/use-mobile-history-gesture";
import type { useTabStore } from "src/view/browser/state/tabs/use-tab-store";
import { afterEach, expect, it, vi } from "vite-plus/test";

type ViewTab = ReturnType<typeof useTabStore>["viewTab"];
const tab = { pinned: false, currentIndex: 1, history: [{}, {}, {}] } as unknown as ViewTab;
const firstTab = { pinned: false, currentIndex: 0, history: [{}, {}] } as unknown as ViewTab;
const dispatch = vi.fn() as unknown as ReturnType<typeof useTabStore>["dispatch"];

function Harness({ viewTab = tab }: { viewTab?: ViewTab }) {
  const { handlers, swipe } = useMobileHistoryGesture(true, viewTab, dispatch);
  return (
    <div {...handlers}>
      <div className="content-area__tab-panel">
        <div data-testid="content">本文</div>
        <div data-testid="overflow" style={{ overflowX: "visible" }}>
          <span>はみ出したレス本文</span>
        </div>
        <div data-testid="scroller" style={{ overflowX: "auto" }}>
          <span>横にスクロールするAA</span>
        </div>
        <input aria-label="入力" />
        <div className="media-viewer">
          <span data-testid="viewer">画像</span>
        </div>
      </div>
      <output data-testid="swipe">{swipe ? swipe.direction + ":" + swipe.progress : ""}</output>
    </div>
  );
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it("はみ出したレス本文では履歴を移動し、横スクロール領域では移動しない", () => {
  render(<Harness />);
  const overflow = screen.getByTestId("overflow");
  const scroller = screen.getByTestId("scroller");
  for (const element of [overflow, scroller]) {
    Object.defineProperties(element, {
      clientWidth: { value: 200 },
      scrollWidth: { value: 300 },
    });
  }
  swipeBy(overflow.firstElementChild!, 100);
  swipeBy(scroller.firstElementChild!, 100);
  expect(dispatch).toHaveBeenCalledOnce();
  expect(dispatch).toHaveBeenCalledWith(expect.objectContaining({ type: "GO_BACK" }));
});

function point(clientX: number, clientY: number) {
  return { identifier: 1, clientX, clientY };
}
function swipeBy(element: Element, dx: number, dy = 0) {
  fireEvent.touchStart(element, { touches: [point(150, 150)] });
  fireEvent.touchMove(element, { touches: [point(150 + dx, 150 + dy)] });
  fireEvent.touchEnd(element, { touches: [], changedTouches: [point(150 + dx, 150 + dy)] });
}

it("本文の左右スワイプで履歴を移動し、縦スクロールや入力では移動しない", () => {
  render(<Harness />);
  swipeBy(screen.getByTestId("content"), 100);
  swipeBy(screen.getByTestId("content"), -100);
  swipeBy(screen.getByTestId("content"), 40, 120);
  swipeBy(screen.getByRole("textbox", { name: "入力" }), 100);
  expect(dispatch).toHaveBeenCalledTimes(2);
  expect(dispatch).toHaveBeenNthCalledWith(1, expect.objectContaining({ type: "GO_BACK" }));
  expect(dispatch).toHaveBeenNthCalledWith(2, expect.objectContaining({ type: "GO_FORWARD" }));
});

it("画像ビューアの横パンでは、拡大中の移動を履歴の移動として扱わない", () => {
  render(<Harness />);
  swipeBy(screen.getByTestId("viewer"), 100);
  expect(dispatch).not.toHaveBeenCalled();
});

it("指の動きに合わせて進捗を返し、確定量に届かず離すと移動せず表示を消す", () => {
  render(<Harness />);
  const content = screen.getByTestId("content");
  fireEvent.touchStart(content, { touches: [point(150, 150)] });
  fireEvent.touchMove(content, { touches: [point(186, 150)] });
  expect(screen.getByTestId("swipe")).toHaveTextContent("back:0.5");
  fireEvent.touchMove(content, { touches: [point(250, 150)] });
  expect(screen.getByTestId("swipe")).toHaveTextContent("back:1");
  fireEvent.touchMove(content, { touches: [point(114, 150)] });
  expect(screen.getByTestId("swipe")).toHaveTextContent("forward:0.5");
  fireEvent.touchEnd(content, { touches: [], changedTouches: [point(114, 150)] });
  expect(screen.getByTestId("swipe")).toBeEmptyDOMElement();
  expect(dispatch).not.toHaveBeenCalled();
});

it("戻れない履歴の先頭では右スワイプの表示も移動も出さない", () => {
  render(<Harness viewTab={firstTab} />);
  const content = screen.getByTestId("content");
  fireEvent.touchStart(content, { touches: [point(150, 150)] });
  fireEvent.touchMove(content, { touches: [point(250, 150)] });
  expect(screen.getByTestId("swipe")).toBeEmptyDOMElement();
  fireEvent.touchEnd(content, { touches: [], changedTouches: [point(250, 150)] });
  expect(dispatch).not.toHaveBeenCalled();
});
