import { cleanup, fireEvent, render } from "@testing-library/react";
import { useRef } from "react";
import { useMouseGesture } from "src/view/browser/hooks/use-mouse-gesture";
import { SCROLL_JUMP_EVENT } from "src/view/browser/utils/scroll-jump-event";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

function GestureSurface({ onMenu }: { onMenu: (event: React.MouseEvent) => void }) {
  const root = useRef<HTMLDivElement>(null);
  useMouseGesture(root);
  return (
    <div className="content-area__tab-panel" data-testid="panel">
      <div ref={root}>
        <article data-res-num="1" onContextMenu={onMenu}>
          <span>レス本文</span>
          <a href="https://example.com/">リンク</a>
        </article>
      </div>
    </div>
  );
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("マウスジェスチャーとコンテキストメニュー", () => {
  it("押下時にメニューが発生する環境でもドラッグ後に末尾へ移動する", () => {
    const drawing = {
      clearRect: vi.fn(),
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      stroke: vi.fn(),
    };
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
      drawing as unknown as CanvasRenderingContext2D,
    );
    const onMenu = vi.fn();
    const view = render(<GestureSurface onMenu={onMenu} />);
    const target = view.getByText("レス本文");
    const panel = view.getByTestId("panel");
    const onJump = vi.fn();
    panel.addEventListener(SCROLL_JUMP_EVENT, onJump);
    Object.defineProperty(panel, "scrollHeight", { value: 1000 });

    fireEvent.mouseDown(target, { button: 2, buttons: 2, clientY: 10 });
    fireEvent.contextMenu(target, { button: 2, buttons: 2, clientY: 10 });
    fireEvent.mouseMove(target, { buttons: 2, clientY: 40 });
    fireEvent.mouseMove(target, { buttons: 2, clientY: 80 });
    fireEvent.mouseUp(target, { button: 2, clientY: 80 });

    expect(onMenu).not.toHaveBeenCalled();
    expect(panel.scrollTop).toBe(1000);
    expect(onJump).toHaveBeenCalledOnce();
  });

  it("移動せず解放したときは元の位置でレスメニューを開く", () => {
    const onMenu = vi.fn();
    const view = render(<GestureSurface onMenu={onMenu} />);
    const target = view.getByText("レス本文");
    fireEvent.mouseDown(target, { button: 2, buttons: 2, clientX: 50, clientY: 70 });
    fireEvent.contextMenu(target, { button: 2, buttons: 2, clientX: 50, clientY: 70 });
    expect(onMenu).not.toHaveBeenCalled();
    fireEvent.mouseUp(target, { button: 2, clientX: 50, clientY: 70 });
    expect(onMenu).toHaveBeenCalledOnce();
    expect(onMenu.mock.calls[0][0]).toMatchObject({ clientX: 50, clientY: 70 });
  });

  it("リンクでは押下時の標準メニューを妨げない", () => {
    const view = render(<GestureSurface onMenu={() => {}} />);
    const link = view.getByText("リンク");
    fireEvent.mouseDown(link, { button: 2, buttons: 2 });
    expect(fireEvent.contextMenu(link, { button: 2, buttons: 2 })).toBe(true);
  });
});
