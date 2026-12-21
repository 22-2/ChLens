import "@testing-library/jest-dom/vitest";

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useRef } from "react";
import { usePopupCloseBehavior } from "src/view/browser/hooks/use-popup-close-behavior";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function PopupCloseGuardHarness({ onClose }: { onClose: () => void }) {
  const { armMouseLeaveCloseSuppression, handleMouseDownCapture, handleMouseLeave } =
    usePopupCloseBehavior({
      closeOnOutsideClick: false,
      onClose,
    });

  return (
    <div
      data-testid="popup"
      onMouseDownCapture={handleMouseDownCapture}
      onMouseLeave={handleMouseLeave}
    >
      <button type="button" onClick={armMouseLeaveCloseSuppression}>
        arm guard
      </button>
      <a href="https://example.com" data-testid="popup-link">
        popup link
      </a>
    </div>
  );
}

function PopupMouseDownHarness({ onPopupMouseDown }: { onPopupMouseDown: () => void }) {
  const { handleMouseDownCapture } = usePopupCloseBehavior({
    closeOnMouseLeave: false,
    closeOnOutsideClick: false,
    onClose: () => undefined,
    onPopupMouseDown,
  });

  return (
    <div data-testid="popup" onMouseDownCapture={handleMouseDownCapture}>
      <div data-testid="plain-area">plain area</div>
      <a href="https://example.com" data-testid="popup-link">
        popup link
      </a>
    </div>
  );
}

function PopupTouchHarness({ onClose }: { onClose: () => void }) {
  const popupRef = useRef<HTMLDivElement>(null);
  usePopupCloseBehavior({ popupRef, onClose, closeOnMouseLeave: false });
  return (
    <>
      <div ref={popupRef} data-popup="true">
        ポップアップ内
      </div>
      <div>ポップアップ外</div>
    </>
  );
}

describe("usePopupCloseBehavior", () => {
  it("外側のタップで閉じたときは、背後の要素へclickを届けない", () => {
    const onClose = vi.fn();
    const onBehindClick = vi.fn();
    render(
      <>
        <PopupTouchHarness onClose={onClose} />
        <button type="button" onClick={onBehindClick}>
          背後のレス
        </button>
      </>,
    );
    const behind = screen.getByText("背後のレス");
    const touch = { identifier: 1, clientX: 20, clientY: 20 };
    fireEvent.touchStart(behind, { touches: [touch] });
    fireEvent.touchEnd(behind, { touches: [], changedTouches: [touch] });
    // タップ後にブラウザが生成する合成clickを模す。
    fireEvent.click(behind);
    expect(onClose).toHaveBeenCalledOnce();
    expect(onBehindClick).not.toHaveBeenCalled();
  });

  it("メディアビューア上のタップでは親のポップアップを閉じない", () => {
    const onClose = vi.fn();
    render(
      <>
        <PopupTouchHarness onClose={onClose} />
        <div className="media-viewer">ビューア</div>
      </>,
    );
    const viewer = screen.getByText("ビューア");
    const touch = { identifier: 1, clientX: 20, clientY: 20 };
    fireEvent.touchStart(viewer, { touches: [touch] });
    fireEvent.touchEnd(viewer, { touches: [], changedTouches: [touch] });
    expect(onClose).not.toHaveBeenCalled();
  });

  it("外側のタップで閉じ、タッチ後のマウスイベントでは重複して閉じない", () => {
    const onClose = vi.fn();
    render(<PopupTouchHarness onClose={onClose} />);
    const outside = screen.getByText("ポップアップ外");
    const touch = { identifier: 1, clientX: 20, clientY: 20 };
    fireEvent.touchStart(outside, { touches: [touch] });
    fireEvent.touchEnd(outside, { touches: [], changedTouches: [touch] });
    expect(onClose).toHaveBeenCalledOnce();
    fireEvent.mouseDown(outside);
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("内側のタップや外側のスクロールでは閉じない", () => {
    const onClose = vi.fn();
    render(<PopupTouchHarness onClose={onClose} />);
    const touch = { identifier: 1, clientX: 20, clientY: 20 };
    const inside = screen.getByText("ポップアップ内");
    fireEvent.touchStart(inside, { touches: [touch] });
    fireEvent.touchEnd(inside, { touches: [], changedTouches: [touch] });
    const outside = screen.getByText("ポップアップ外");
    fireEvent.touchStart(outside, { touches: [touch] });
    fireEvent.touchMove(outside, { touches: [{ ...touch, clientY: 80 }] });
    fireEvent.touchEnd(outside, { touches: [], changedTouches: [{ ...touch, clientY: 80 }] });
    expect(onClose).not.toHaveBeenCalled();
  });

  it("ポップアップ上に開いたスマホ用メニューの操作では親を閉じない", () => {
    const onClose = vi.fn();
    render(
      <>
        <PopupTouchHarness onClose={onClose} />
        <div className="mobile-menu">メニュー項目</div>
      </>,
    );
    const menu = screen.getByText("メニュー項目");
    const touch = { identifier: 1, clientX: 20, clientY: 20 };
    fireEvent.touchStart(menu, { touches: [touch] });
    fireEvent.touchEnd(menu, { touches: [], changedTouches: [touch] });
    fireEvent.mouseDown(menu);
    expect(onClose).not.toHaveBeenCalled();
  });
  it("middle click 直後の mouseleave close を抑止する", () => {
    const onClose = vi.fn();

    render(<PopupCloseGuardHarness onClose={onClose} />);

    fireEvent.click(screen.getByRole("button", { name: "arm guard" }));
    fireEvent.mouseLeave(screen.getByTestId("popup"), {
      relatedTarget: null,
    });

    expect(onClose).not.toHaveBeenCalled();
  });

  it("middle click 後は遅延した最初の mouseleave も1回は抑止する", () => {
    const onClose = vi.fn();

    vi.useFakeTimers();
    render(<PopupCloseGuardHarness onClose={onClose} />);

    fireEvent.click(screen.getByRole("button", { name: "arm guard" }));
    vi.advanceTimersByTime(1000);
    fireEvent.mouseLeave(screen.getByTestId("popup"), {
      relatedTarget: null,
    });

    expect(onClose).not.toHaveBeenCalled();
  });

  it("リンクの左クリック操作直後の mouseleave close も抑止する", () => {
    const onClose = vi.fn();

    render(<PopupCloseGuardHarness onClose={onClose} />);

    fireEvent.mouseDown(screen.getByTestId("popup-link"), { button: 0 });
    fireEvent.mouseLeave(screen.getByTestId("popup"), {
      relatedTarget: null,
    });

    expect(onClose).not.toHaveBeenCalled();
  });

  it("popup内リンクの mousedown では枝閉じ用 onPopupMouseDown を呼ばない", () => {
    const onPopupMouseDown = vi.fn();

    render(<PopupMouseDownHarness onPopupMouseDown={onPopupMouseDown} />);

    fireEvent.mouseDown(screen.getByTestId("popup-link"), { button: 0 });

    expect(onPopupMouseDown).not.toHaveBeenCalled();
  });

  it("popup本体の通常領域 mousedown では枝閉じ用 onPopupMouseDown を呼ぶ", () => {
    const onPopupMouseDown = vi.fn();

    render(<PopupMouseDownHarness onPopupMouseDown={onPopupMouseDown} />);

    fireEvent.mouseDown(screen.getByTestId("plain-area"), { button: 0 });

    expect(onPopupMouseDown).toHaveBeenCalledOnce();
  });
});
