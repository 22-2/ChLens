import "@testing-library/jest-dom/vitest";

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useRef, useState } from "react";
import type { FilterBarPlacement } from "src/view/browser/pages/thread/use-thread-top-bar";
import { useThreadTopScrollOpenFilter } from "src/view/browser/pages/thread/use-thread-top-scroll-open-filter";
import { afterEach, describe, expect, it } from "vite-plus/test";

function WheelFilterHarness({ isActive = true }: { isActive?: boolean }) {
  const rootRef = useRef<HTMLDivElement>(null);
  const [activeTopBar, setActiveTopBar] = useState<"none" | "filter">("none");
  const [filterBarPlacement, setFilterBarPlacement] = useState<FilterBarPlacement>("thread");
  const [openCount, setOpenCount] = useState(0);
  const openFilterToolbar = () => {
    setOpenCount((prev) => prev + 1);
    setActiveTopBar("filter");
  };
  const closeTopBar = () => {
    setActiveTopBar("none");
  };

  useThreadTopScrollOpenFilter({
    activeTopBar,
    closeTopBar,
    filterBarPlacement,
    isActive,
    openFilterToolbar,
    rootRef,
  });

  return (
    <div data-testid="scroll-container" className="content-area__tab-panel">
      <div ref={rootRef} className="thread-page">
        <output data-testid="active-top-bar">{activeTopBar}</output>
        <output data-testid="open-count">{openCount}</output>
        <button type="button" onClick={() => setActiveTopBar("filter")}>
          menu open
        </button>
        <button type="button" onClick={() => setFilterBarPlacement("viewport")}>
          画面上端へ移す
        </button>
        <div style={{ height: 200 }}>body</div>
      </div>
    </div>
  );
}

describe("useThreadTopScrollOpenFilter", () => {
  afterEach(() => {
    cleanup();
  });

  it("スレ最上部で上方向へホイールするとフィルタバーを開く", () => {
    render(<WheelFilterHarness />);

    const scrollContainer = screen.getByTestId("scroll-container") as HTMLDivElement;
    Object.defineProperty(scrollContainer, "scrollTop", {
      configurable: true,
      get: () => 0,
    });

    fireEvent.wheel(scrollContainer, { deltaY: -48 });

    expect(screen.getByTestId("active-top-bar")).toHaveTextContent("filter");
    expect(screen.getByTestId("open-count")).toHaveTextContent("1");
  });

  it("まだ上端に達していない時はフィルタバーを開かない", () => {
    render(<WheelFilterHarness />);

    const scrollContainer = screen.getByTestId("scroll-container") as HTMLDivElement;
    Object.defineProperty(scrollContainer, "scrollTop", {
      configurable: true,
      get: () => 24,
    });

    fireEvent.wheel(scrollContainer, { deltaY: -48 });

    expect(screen.getByTestId("active-top-bar")).toHaveTextContent("none");
    expect(screen.getByTestId("open-count")).toHaveTextContent("0");
  });

  it("Ctrl+wheel のズーム操作ではフィルタバーを開かない", () => {
    render(<WheelFilterHarness />);

    const scrollContainer = screen.getByTestId("scroll-container") as HTMLDivElement;
    Object.defineProperty(scrollContainer, "scrollTop", {
      configurable: true,
      get: () => 0,
    });

    fireEvent.wheel(scrollContainer, { ctrlKey: true, deltaY: -48 });

    expect(screen.getByTestId("active-top-bar")).toHaveTextContent("none");
    expect(screen.getByTestId("open-count")).toHaveTextContent("0");
  });

  it("上端ホイールで開いたフィルタは下方向のホイールで閉じる", () => {
    render(<WheelFilterHarness />);

    const scrollContainer = screen.getByTestId("scroll-container") as HTMLDivElement;
    Object.defineProperty(scrollContainer, "scrollTop", {
      configurable: true,
      get: () => 0,
    });

    fireEvent.wheel(scrollContainer, { deltaY: -48 });
    expect(screen.getByTestId("active-top-bar")).toHaveTextContent("filter");

    const closeWheelEvent = new WheelEvent("wheel", {
      bubbles: true,
      cancelable: true,
      deltaY: 48,
    });
    fireEvent(scrollContainer, closeWheelEvent);

    expect(closeWheelEvent.defaultPrevented).toBe(true);
    expect(screen.getByTestId("active-top-bar")).toHaveTextContent("none");

    const nextWheelEvent = new WheelEvent("wheel", {
      bubbles: true,
      cancelable: true,
      deltaY: 48,
    });
    fireEvent(scrollContainer, nextWheelEvent);
    expect(nextWheelEvent.defaultPrevented).toBe(false);
  });

  it("上端ホイールで開いたフィルタを画面上端へ移した後は、下方向のホイールで閉じない", () => {
    render(<WheelFilterHarness />);

    const scrollContainer = screen.getByTestId("scroll-container") as HTMLDivElement;
    Object.defineProperty(scrollContainer, "scrollTop", {
      configurable: true,
      get: () => 0,
    });

    fireEvent.wheel(scrollContainer, { deltaY: -48 });
    expect(screen.getByTestId("active-top-bar")).toHaveTextContent("filter");

    fireEvent.click(screen.getByRole("button", { name: "画面上端へ移す" }));

    const wheelEvent = new WheelEvent("wheel", {
      bubbles: true,
      cancelable: true,
      deltaY: 48,
    });
    fireEvent(scrollContainer, wheelEvent);

    expect(wheelEvent.defaultPrevented).toBe(false);
    expect(screen.getByTestId("active-top-bar")).toHaveTextContent("filter");
  });

  it("別の導線で開いたフィルタは下方向のホイールで閉じない", () => {
    render(<WheelFilterHarness />);

    const scrollContainer = screen.getByTestId("scroll-container") as HTMLDivElement;
    fireEvent.click(screen.getByRole("button", { name: "menu open" }));

    fireEvent.wheel(scrollContainer, { deltaY: 48 });

    expect(screen.getByTestId("active-top-bar")).toHaveTextContent("filter");
    expect(screen.getByTestId("open-count")).toHaveTextContent("0");
  });
});
