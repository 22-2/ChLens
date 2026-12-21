import "@testing-library/jest-dom/vitest";

import { cleanup, render, screen } from "@testing-library/react";
import { ThreadFilterBarSlot } from "src/view/browser/pages/thread/ThreadFilterBarSlot";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

function renderSlot(placement: "thread" | "viewport") {
  return render(
    <ThreadFilterBarSlot placement={placement}>
      <span>フィルタ</span>
    </ThreadFilterBarSlot>,
  );
}

describe("ThreadFilterBarSlot", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("スレ上端に置くときは通常の流れに残し、余白を入れない", () => {
    renderSlot("thread");

    const bar = screen.getByText("フィルタ").parentElement;
    expect(bar).toHaveClass("thread-page__filter-bar");
    expect(bar).not.toHaveClass("thread-page__filter-bar--viewport");
    expect(bar).not.toHaveAttribute("style");
    expect(bar?.nextElementSibling).toHaveStyle({ height: "0px" });
  });

  it("画面上端へ移すときは本文ペインの左右位置に合わせ、移す前と同じ高さの余白を残す", () => {
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(48);
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
      left: 120,
      width: 640,
      top: 0,
      right: 760,
      bottom: 48,
      height: 48,
      x: 120,
      y: 0,
      toJSON: () => ({}),
    });
    const { rerender } = renderSlot("thread");

    rerender(
      <ThreadFilterBarSlot placement="viewport">
        <span>フィルタ</span>
      </ThreadFilterBarSlot>,
    );

    const bar = screen.getByText("フィルタ").parentElement;
    expect(bar).toHaveClass("thread-page__filter-bar--viewport");
    expect(bar).toHaveStyle({ left: "120px", width: "640px" });
    expect(bar?.nextElementSibling).toHaveStyle({ height: "48px" });
  });

  it("スレ上端へ戻すと、画面上端用の位置と余白を外す", () => {
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(48);
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
      left: 120,
      width: 640,
      top: 0,
      right: 760,
      bottom: 48,
      height: 48,
      x: 120,
      y: 0,
      toJSON: () => ({}),
    });
    const { rerender } = renderSlot("viewport");

    rerender(
      <ThreadFilterBarSlot placement="thread">
        <span>フィルタ</span>
      </ThreadFilterBarSlot>,
    );

    const bar = screen.getByText("フィルタ").parentElement;
    expect(bar).not.toHaveClass("thread-page__filter-bar--viewport");
    expect(bar?.style.left).toBe("");
    expect(bar?.style.width).toBe("");
    expect(bar?.nextElementSibling).toHaveStyle({ height: "0px" });
  });
});
