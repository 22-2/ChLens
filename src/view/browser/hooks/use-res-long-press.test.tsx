import { act, fireEvent, render } from "@testing-library/react";
import { useResLongPress } from "src/view/browser/hooks/use-res-long-press";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

function Response({ onMenu, onClick }: { onMenu: () => void; onClick: () => void }) {
  const handlers = useResLongPress();
  return (
    <article {...handlers} onContextMenu={onMenu} onClick={onClick}>
      本文<a href="#">リンク</a>
    </article>
  );
}

describe("Androidのレス長押し", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("長押しでメニューを開き、直後のタップを抑止する", () => {
    vi.stubGlobal("__CHLENS_TAURI_ANDROID_BUILD__", true);
    vi.useFakeTimers();
    const onMenu = vi.fn();
    const onClick = vi.fn();
    const { container } = render(<Response onMenu={onMenu} onClick={onClick} />);
    const article = container.querySelector("article")!;
    fireEvent.touchStart(article, { touches: [{ identifier: 1, clientX: 20, clientY: 30 }] });
    act(() => {
      vi.advanceTimersByTime(500);
    });
    fireEvent.touchEnd(article, { touches: [] });
    fireEvent.click(article);
    expect(onMenu).toHaveBeenCalledTimes(1);
    expect(onClick).not.toHaveBeenCalled();
  });

  it("スクロールやリンクの長押しではレスメニューを開かない", () => {
    vi.stubGlobal("__CHLENS_TAURI_ANDROID_BUILD__", true);
    vi.useFakeTimers();
    const onMenu = vi.fn();
    const { container } = render(<Response onMenu={onMenu} onClick={() => {}} />);
    const article = container.querySelector("article")!;
    fireEvent.touchStart(article, { touches: [{ identifier: 1, clientX: 0, clientY: 0 }] });
    fireEvent.touchMove(article, { touches: [{ identifier: 1, clientX: 0, clientY: 20 }] });
    act(() => {
      vi.advanceTimersByTime(500);
    });
    fireEvent.touchStart(container.querySelector("a")!, {
      touches: [{ identifier: 2, clientX: 0, clientY: 0 }],
    });
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(onMenu).not.toHaveBeenCalled();
  });
});
