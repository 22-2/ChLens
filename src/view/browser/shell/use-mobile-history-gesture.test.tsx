import "@testing-library/jest-dom/vitest";

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useMobileHistoryGesture } from "src/view/browser/shell/use-mobile-history-gesture";
import type { useTabStore } from "src/view/browser/state/tabs/use-tab-store";
import { afterEach, expect, it, vi } from "vite-plus/test";

const tab = { pinned: false, currentIndex: 1, history: [{}, {}, {}] } as unknown as ReturnType<
  typeof useTabStore
>["viewTab"];
const dispatch = vi.fn() as unknown as ReturnType<typeof useTabStore>["dispatch"];
function Harness() {
  const gesture = useMobileHistoryGesture(true, tab, dispatch);
  return (
    <div {...gesture}>
      <div className="content-area__tab-panel">
        <div data-testid="content">本文</div>
        <input aria-label="入力" />
      </div>
    </div>
  );
}
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});
function swipe(element: Element, dx: number, dy = 0) {
  fireEvent.touchStart(element, { touches: [{ identifier: 1, clientX: 150, clientY: 150 }] });
  fireEvent.touchEnd(element, {
    touches: [],
    changedTouches: [{ identifier: 1, clientX: 150 + dx, clientY: 150 + dy }],
  });
}
it("本文の左右スワイプで履歴を移動し、縦スクロールや入力では移動しない", () => {
  render(<Harness />);
  swipe(screen.getByTestId("content"), 100);
  swipe(screen.getByTestId("content"), -100);
  swipe(screen.getByTestId("content"), 40, 120);
  swipe(screen.getByRole("textbox", { name: "入力" }), 100);
  expect(dispatch).toHaveBeenCalledTimes(2);
  expect(dispatch).toHaveBeenNthCalledWith(1, expect.objectContaining({ type: "GO_BACK" }));
  expect(dispatch).toHaveBeenNthCalledWith(2, expect.objectContaining({ type: "GO_FORWARD" }));
});
