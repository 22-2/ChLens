import type { MouseEvent as ReactMouseEvent, TouchEvent } from "react";
import { useCallback, useEffect, useRef } from "react";
import { isTauriAndroidBuild } from "src/app/platform/runtime";

const LONG_PRESS_MS = 500;
const MOVE_LIMIT = 10;

/** スクロールやリンク操作を妨げず、レス本体の長押しを既存のメニューへ渡す。 */
export function useResLongPress() {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const start = useRef<{ x: number; y: number; id: number } | null>(null);
  const opened = useRef(false);
  const cancel = useCallback(() => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
    start.current = null;
  }, []);
  useEffect(() => cancel, [cancel]);

  return {
    onTouchStart: (event: TouchEvent<HTMLElement>) => {
      cancel();
      opened.current = false;
      if (!isTauriAndroidBuild() || event.touches.length !== 1) return;
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest("a, button, input, textarea, select, .res__thumb, .res__media-embed"))
        return;
      const touch = event.touches[0];
      const element = event.currentTarget;
      const { clientX: x, clientY: y, identifier: id } = touch;
      start.current = { x, y, id };
      timer.current = setTimeout(() => {
        timer.current = null;
        opened.current = true;
        // 右クリックと同じ経路を使い、レス番号やポップアップ階層を維持する。
        element.dispatchEvent(
          new MouseEvent("contextmenu", {
            bubbles: true,
            cancelable: true,
            clientX: x,
            clientY: y,
          }),
        );
      }, LONG_PRESS_MS);
    },
    onTouchMove: (event: TouchEvent<HTMLElement>) => {
      const initial = start.current;
      if (!initial) return;
      const touch = Array.from(event.touches).find((item) => item.identifier === initial.id);
      if (
        !touch ||
        event.touches.length !== 1 ||
        Math.hypot(touch.clientX - initial.x, touch.clientY - initial.y) > MOVE_LIMIT
      )
        cancel();
    },
    onTouchEnd: cancel,
    onTouchCancel: cancel,
    onContextMenuCapture: (event: ReactMouseEvent<HTMLElement>) => {
      if (!isTauriAndroidBuild() || !event.nativeEvent.isTrusted) return;
      if (opened.current) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      cancel();
      opened.current = true;
    },
    onClickCapture: (event: ReactMouseEvent<HTMLElement>) => {
      if (!opened.current) return;
      opened.current = false;
      event.preventDefault();
      event.stopPropagation();
    },
  };
}
