import type { TouchEvent } from "react";
import { useCallback, useRef } from "react";
import { tabActions } from "src/view/browser/state/tabs/tab-store-actions";
import type { useTabStore } from "src/view/browser/state/tabs/use-tab-store";
import { canGoBack, canGoForward } from "src/view/browser/types";

/** 本文の横スワイプだけを履歴移動として扱い、縦スクロールや入力操作を邪魔しない。 */
export function useMobileHistoryGesture(
  enabled: boolean,
  viewTab: ReturnType<typeof useTabStore>["viewTab"],
  dispatch: ReturnType<typeof useTabStore>["dispatch"],
) {
  const start = useRef<{ x: number; y: number; time: number; id: number } | null>(null);
  const onTouchStartCapture = useCallback(
    (event: TouchEvent<HTMLElement>) => {
      start.current = null;
      if (!enabled || event.touches.length !== 1 || !(event.target instanceof Element)) return;
      const panel = event.target.closest(".content-area__tab-panel");
      if (!panel || event.target.closest("input, textarea, select, button, [contenteditable=true]"))
        return;
      // 横スクロール可能な画像や表では、その領域自身の操作を優先する。
      for (
        let node: Element | null = event.target;
        node && node !== panel;
        node = node.parentElement
      ) {
        if (node.scrollWidth > node.clientWidth + 1 && node.clientWidth > 0) return;
      }
      const touch = event.touches[0];
      start.current = {
        x: touch.clientX,
        y: touch.clientY,
        time: Date.now(),
        id: touch.identifier,
      };
    },
    [enabled],
  );
  const onTouchEndCapture = useCallback(
    (event: TouchEvent<HTMLElement>) => {
      const origin = start.current;
      start.current = null;
      if (!origin || event.touches.length !== 0 || Date.now() - origin.time > 700) return;
      const touch = Array.from(event.changedTouches).find(
        (candidate) => candidate.identifier === origin.id,
      );
      if (!touch) return;
      const dx = touch.clientX - origin.x;
      const dy = touch.clientY - origin.y;
      if (Math.abs(dx) < 80 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
      if (dx > 0 && canGoBack(viewTab)) dispatch(tabActions.goBack());
      if (dx < 0 && canGoForward(viewTab)) dispatch(tabActions.goForward());
    },
    [dispatch, viewTab],
  );
  const onTouchCancelCapture = useCallback(() => {
    start.current = null;
  }, []);
  return { onTouchStartCapture, onTouchEndCapture, onTouchCancelCapture };
}
