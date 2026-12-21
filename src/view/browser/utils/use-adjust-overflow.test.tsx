import "@testing-library/jest-dom/vitest";

import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { useRef } from "react";
import {
  getPopupViewportBounds,
  useAdjustOverflow,
} from "src/view/browser/utils/use-adjust-overflow";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

describe("getPopupViewportBounds", () => {
  it("Androidのナビゲーションバー上端を表示範囲の下端にする", () => {
    const shell = document.createElement("div");
    shell.className = "browser-shell";
    shell.dataset.android = "true";
    const bar = document.createElement("div");
    bar.className = "nav-bar--mobile";
    bar.getBoundingClientRect = () => ({ top: 600, bottom: 648, height: 48 }) as DOMRect;
    shell.append(bar);
    document.body.append(shell);
    expect(getPopupViewportBounds().bottom).toBe(600);
    shell.remove();
  });
  beforeEach(() => {
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      value: 1280,
    });
    Object.defineProperty(window, "innerHeight", {
      configurable: true,
      value: 720,
    });
  });

  afterEach(() => {
    cleanup();
    document.body.innerHTML = "";
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("ステータスバーがある時はその上端までを有効ビューポートにする", () => {
    const statusBar = document.createElement("footer");
    statusBar.className = "status-bar";
    statusBar.getBoundingClientRect = () => ({ top: 696, bottom: 720, height: 24 }) as DOMRect;
    document.body.appendChild(statusBar);

    expect(getPopupViewportBounds()).toEqual({
      left: 0,
      top: 0,
      right: 1280,
      bottom: 696,
      width: 1280,
      height: 696,
    });
  });

  it("ステータスバーが無い時は通常のwindow内寸を返す", () => {
    expect(getPopupViewportBounds()).toEqual({
      left: 0,
      top: 0,
      right: 1280,
      bottom: 720,
      width: 1280,
      height: 720,
    });
  });

  it("別窓WindowProxyにHTMLElement constructorがなくてもステータスバーを判定する", () => {
    const viewDocument = document.implementation.createHTMLDocument("detached");
    const statusBar = viewDocument.createElement("footer");
    statusBar.className = "status-bar";
    statusBar.getBoundingClientRect = () => ({ top: 696, bottom: 720, height: 24 }) as DOMRect;
    viewDocument.body.appendChild(statusBar);
    const viewWindow = {
      document: viewDocument,
      innerWidth: 1280,
      innerHeight: 720,
    } as unknown as Window;

    // 表示先Documentに属する要素はconstructorが見えなくても座標計算へ利用する。
    expect(getPopupViewportBounds(viewWindow, viewDocument)).toEqual({
      left: 0,
      top: 0,
      right: 1280,
      bottom: 696,
      width: 1280,
      height: 696,
    });
  });
});

describe("useAdjustOverflow", () => {
  afterEach(() => {
    cleanup();
    document.body.innerHTML = "";
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("Androidではポップアップの高さを表示領域の半分までに抑える", () => {
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 400 });
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 800 });
    const shell = document.createElement("div");
    shell.className = "browser-shell";
    shell.dataset.android = "true";
    document.body.append(shell);
    // jsdomでは寸法が0になり補正が早期returnされるため、表示中のポップアップとして寸法を与える。
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
      this: HTMLElement,
    ) {
      if (this.dataset.testid === "popup") {
        return { left: 10, top: 10, right: 210, bottom: 110, width: 200, height: 100 } as DOMRect;
      }
      return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 } as DOMRect;
    });
    function Harness() {
      const ref = useRef<HTMLDivElement>(null);
      useAdjustOverflow(ref, 8);
      return <div ref={ref} data-testid="popup" style={{ left: 10, top: 10 }} />;
    }
    const { getByTestId } = render(<Harness />, { container: shell });
    // 表示領域800pxの半分で、余白を引いた高さ（784px）より小さい400pxに制限される。
    expect((getByTestId("popup") as HTMLElement).style.maxHeight).toBe("400px");
  });

  it.each([
    { aboveY: 620, expected: "520px" },
    { aboveY: 50, expected: "612px" },
  ])("下に収まらないとき上側の余裕に応じて配置する: $aboveY", ({ aboveY, expected }) => {
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 1280 });
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 720 });
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
      this: HTMLElement,
    ) {
      if (this.dataset.testid === "popup") {
        return { left: 100, top: 650, right: 300, bottom: 750, width: 200, height: 100 } as DOMRect;
      }
      return { left: 0, top: 0, width: 0, height: 0 } as DOMRect;
    });
    function Harness() {
      const ref = useRef<HTMLDivElement>(null);
      useAdjustOverflow(ref, 8, aboveY);
      return <div ref={ref} data-testid="popup" style={{ left: 100, top: 650 }} />;
    }
    expect((render(<Harness />).getByTestId("popup") as HTMLElement).style.top).toBe(expected);
  });

  it("下端補正でステータスバー領域を避ける", () => {
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      value: 1280,
    });
    Object.defineProperty(window, "innerHeight", {
      configurable: true,
      value: 720,
    });

    const statusBar = document.createElement("footer");
    statusBar.className = "status-bar";
    statusBar.getBoundingClientRect = () => ({ top: 696, bottom: 720, height: 24 }) as DOMRect;
    document.body.appendChild(statusBar);

    const getBoundingClientRectSpy = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockImplementation(function mockGetBoundingClientRect(this: HTMLElement) {
        if (this.classList.contains("status-bar")) {
          return { top: 696, bottom: 720, height: 24 } as DOMRect;
        }
        if (this.dataset.testid === "popup") {
          return {
            left: 100,
            top: 650,
            right: 300,
            bottom: 750,
            width: 200,
            height: 100,
          } as DOMRect;
        }
        return {
          left: 0,
          top: 0,
          right: 0,
          bottom: 0,
          width: 0,
          height: 0,
        } as DOMRect;
      });

    function Harness() {
      const ref = useRef<HTMLDivElement>(null);
      useAdjustOverflow(ref, 8);

      return <div ref={ref} data-testid="popup" style={{ left: 100, top: 650 }} />;
    }

    const { getByTestId } = render(<Harness />);
    const popup = getByTestId("popup") as HTMLDivElement;

    expect(popup.style.top).toBe("588px");
    getBoundingClientRectSpy.mockRestore();
  });

  it("ポップアップの寸法変更後も下端補正を再適用する", () => {
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      value: 1280,
    });
    Object.defineProperty(window, "innerHeight", {
      configurable: true,
      value: 720,
    });

    const statusBar = document.createElement("footer");
    statusBar.className = "status-bar";
    statusBar.getBoundingClientRect = () => ({ top: 696, bottom: 720, height: 24 }) as DOMRect;
    document.body.appendChild(statusBar);

    let popupHeight = 100;
    let triggerResizeObserver: (() => void) | undefined;
    class ResizeObserverStub {
      constructor(callback: ResizeObserverCallback) {
        triggerResizeObserver = () => callback([], this as unknown as ResizeObserver);
      }

      observe(): void {}

      disconnect(): void {}
    }
    vi.stubGlobal("ResizeObserver", ResizeObserverStub);

    const getBoundingClientRectSpy = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockImplementation(function mockGetBoundingClientRect(this: HTMLElement) {
        if (this.classList.contains("status-bar")) {
          return { top: 696, bottom: 720, height: 24 } as DOMRect;
        }
        if (this.dataset.testid === "popup") {
          const top = Number.parseFloat(this.style.top) || 650;
          return {
            left: 100,
            top,
            right: 300,
            bottom: top + popupHeight,
            width: 200,
            height: popupHeight,
          } as DOMRect;
        }
        return {
          left: 0,
          top: 0,
          right: 0,
          bottom: 0,
          width: 0,
          height: 0,
        } as DOMRect;
      });

    function Harness() {
      const ref = useRef<HTMLDivElement>(null);
      useAdjustOverflow(ref, 8);

      return <div ref={ref} data-testid="popup" style={{ left: 100, top: 650 }} />;
    }

    const { getByTestId } = render(<Harness />);
    const popup = getByTestId("popup") as HTMLDivElement;

    expect(popup.style.top).toBe("588px");

    popupHeight = 180;
    act(() => {
      triggerResizeObserver?.();
    });

    expect(popup.style.top).toBe("508px");
    getBoundingClientRectSpy.mockRestore();
  });

  it("viewportのresize後もステータスバー領域を避ける", () => {
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      value: 1280,
    });
    Object.defineProperty(window, "innerHeight", {
      configurable: true,
      value: 800,
    });

    let statusBarTop = 776;
    const statusBar = document.createElement("footer");
    statusBar.className = "status-bar";
    statusBar.getBoundingClientRect = () =>
      ({ top: statusBarTop, bottom: 800, height: 24 }) as DOMRect;
    document.body.appendChild(statusBar);

    const getBoundingClientRectSpy = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockImplementation(function mockGetBoundingClientRect(this: HTMLElement) {
        if (this.classList.contains("status-bar")) {
          return { top: statusBarTop, bottom: window.innerHeight, height: 24 } as DOMRect;
        }
        if (this.dataset.testid === "popup") {
          const top = Number.parseFloat(this.style.top) || 650;
          return {
            left: 100,
            top,
            right: 300,
            bottom: top + 100,
            width: 200,
            height: 100,
          } as DOMRect;
        }
        return {
          left: 0,
          top: 0,
          right: 0,
          bottom: 0,
          width: 0,
          height: 0,
        } as DOMRect;
      });

    function Harness() {
      const ref = useRef<HTMLDivElement>(null);
      useAdjustOverflow(ref, 8);

      return <div ref={ref} data-testid="popup" style={{ left: 100, top: 650 }} />;
    }

    const { getByTestId } = render(<Harness />);
    const popup = getByTestId("popup") as HTMLDivElement;

    expect(popup.style.top).toBe("650px");

    Object.defineProperty(window, "innerHeight", {
      configurable: true,
      value: 720,
    });
    statusBarTop = 696;
    fireEvent(window, new Event("resize"));

    expect(popup.style.top).toBe("588px");
    getBoundingClientRectSpy.mockRestore();
  });

  it("非表示の間は位置を書き換えず、表示後も元の位置を保つ", () => {
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      value: 1280,
    });
    Object.defineProperty(window, "innerHeight", {
      configurable: true,
      value: 720,
    });

    // 変更理由: タブ切り替えで display:none になると、寸法0のrectが返り左上にはみ出していると誤判定されていた。
    let hidden = false;
    let triggerResizeObserver: (() => void) | undefined;
    class ResizeObserverStub {
      constructor(callback: ResizeObserverCallback) {
        triggerResizeObserver = () => callback([], this as unknown as ResizeObserver);
      }

      observe(): void {}

      disconnect(): void {}
    }
    vi.stubGlobal("ResizeObserver", ResizeObserverStub);

    const getBoundingClientRectSpy = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockImplementation(function mockGetBoundingClientRect(this: HTMLElement) {
        if (this.dataset.testid === "popup" && hidden) {
          return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 } as DOMRect;
        }
        if (this.dataset.testid === "popup") {
          const left = Number.parseFloat(this.style.left);
          const top = Number.parseFloat(this.style.top);
          return {
            left,
            top,
            right: left + 200,
            bottom: top + 100,
            width: 200,
            height: 100,
          } as DOMRect;
        }
        return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 } as DOMRect;
      });

    function Harness() {
      const ref = useRef<HTMLDivElement>(null);
      useAdjustOverflow(ref, 8);

      return <div ref={ref} data-testid="popup" style={{ left: 300, top: 400 }} />;
    }

    const { getByTestId } = render(<Harness />);
    const popup = getByTestId("popup") as HTMLDivElement;
    expect(popup.style.left).toBe("300px");
    expect(popup.style.top).toBe("400px");

    // タブを切り替えて非表示になり、寸法0でResizeObserverが通知される。
    hidden = true;
    act(() => {
      triggerResizeObserver?.();
    });
    expect(popup.style.left).toBe("300px");
    expect(popup.style.top).toBe("400px");

    // 表示に戻ると、元の位置のまま再測定されて位置は変わらない。
    hidden = false;
    act(() => {
      triggerResizeObserver?.();
    });
    expect(popup.style.left).toBe("300px");
    expect(popup.style.top).toBe("400px");
    getBoundingClientRectSpy.mockRestore();
  });
});
