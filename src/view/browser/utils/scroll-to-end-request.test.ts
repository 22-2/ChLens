import {
  requestScrollToEnd,
  SCROLL_TO_END_REQUEST_EVENT,
} from "src/view/browser/utils/scroll-to-end-request";
import { describe, expect, it, vi } from "vite-plus/test";

describe("最下部への移動の依頼", () => {
  it("受け取る側がなければ、依頼は受け付けられなかったものとして扱う", () => {
    const container = document.createElement("div");

    expect(requestScrollToEnd(container, window)).toBe(false);
  });

  it("受け取る側が既定の動作を止めたら、受け付けられたものとして扱う", () => {
    const container = document.createElement("div");
    const listener = vi.fn((event: Event) => event.preventDefault());
    container.addEventListener(SCROLL_TO_END_REQUEST_EVENT, listener);

    expect(requestScrollToEnd(container, window)).toBe(true);
    expect(listener).toHaveBeenCalledOnce();
  });

  it("受け取る側が既定の動作を止めなければ、受け付けられなかったものとして扱う", () => {
    const container = document.createElement("div");
    container.addEventListener(SCROLL_TO_END_REQUEST_EVENT, () => {});

    expect(requestScrollToEnd(container, window)).toBe(false);
  });
});
