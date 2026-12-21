import type { TouchEvent } from "react";
import { useCallback, useRef, useState } from "react";
import { tabActions } from "src/view/browser/state/tabs/tab-store-actions";
import type { useTabStore } from "src/view/browser/state/tabs/use-tab-store";
import { canGoBack, canGoForward } from "src/view/browser/types";

/** 横スワイプの確定に必要な移動量（px）。 */
export const HISTORY_SWIPE_COMMIT_DISTANCE = 72;
/** 縦横どちらの操作か判定し始める移動量（px）。 */
const AXIS_LOCK_DISTANCE = 12;
/** 横方向と判定するために、縦移動に対して必要な横移動の比率。 */
const HORIZONTAL_RATIO = 1.5;
// 変更理由: 画像ビューアはスレのタブ内に描画されるため、ここを除外しないと拡大中の横パンが履歴移動に化ける。
const IGNORED_TARGETS =
  'input, textarea, select, button, [contenteditable=true], [data-popup="true"], .context-menu, .mini-window, .media-viewer';

export interface HistorySwipe {
  /** back は右へ、forward は左へ動かしたとき。 */
  direction: "back" | "forward";
  /** 0〜1。1になった状態で指を離すと移動する。 */
  progress: number;
}

interface Gesture {
  x: number;
  y: number;
  id: number;
  axis: "undetermined" | "horizontal" | "vertical";
}

/** 横スクロールできる領域の中では、その領域自身の操作を優先する。 */
function isInsideHorizontalScroller(target: Element, panel: Element): boolean {
  for (let node: Element | null = target; node && node !== panel; node = node.parentElement) {
    const overflowX = node.ownerDocument.defaultView?.getComputedStyle(node).overflowX;
    // レスの文字や画像がはみ出しただけの親要素は、横スクロール領域ではない。
    if (
      (overflowX === "auto" || overflowX === "scroll") &&
      node.scrollWidth > node.clientWidth + 1 &&
      node.clientWidth > 0
    )
      return true;
  }
  return false;
}

/**
 * 本文の横スワイプを履歴移動として扱い、指の動きに合わせた進捗を返す。
 * 縦スクロールや入力操作、ポップアップ内の操作は邪魔しない。
 */
export function useMobileHistoryGesture(
  enabled: boolean,
  viewTab: ReturnType<typeof useTabStore>["viewTab"],
  dispatch: ReturnType<typeof useTabStore>["dispatch"],
) {
  const gesture = useRef<Gesture | null>(null);
  const [swipe, setSwipe] = useState<HistorySwipe | null>(null);

  const cancel = useCallback(() => {
    gesture.current = null;
    setSwipe(null);
  }, []);

  const onTouchStartCapture = useCallback(
    (event: TouchEvent<HTMLElement>) => {
      cancel();
      if (!enabled || event.touches.length !== 1 || !(event.target instanceof Element)) return;
      const panel = event.target.closest(".content-area__tab-panel");
      if (!panel || event.target.closest(IGNORED_TARGETS)) return;
      if (isInsideHorizontalScroller(event.target, panel)) return;
      const touch = event.touches[0];
      gesture.current = {
        x: touch.clientX,
        y: touch.clientY,
        id: touch.identifier,
        axis: "undetermined",
      };
    },
    [cancel, enabled],
  );

  const onTouchMoveCapture = useCallback(
    (event: TouchEvent<HTMLElement>) => {
      const current = gesture.current;
      if (!current) return;
      const touch = Array.from(event.touches).find(
        (candidate) => candidate.identifier === current.id,
      );
      if (!touch || event.touches.length !== 1) {
        cancel();
        return;
      }
      const dx = touch.clientX - current.x;
      const dy = touch.clientY - current.y;
      if (current.axis === "undetermined") {
        if (Math.abs(dx) < AXIS_LOCK_DISTANCE && Math.abs(dy) < AXIS_LOCK_DISTANCE) return;
        current.axis = Math.abs(dx) > Math.abs(dy) * HORIZONTAL_RATIO ? "horizontal" : "vertical";
      }
      if (current.axis === "vertical") {
        cancel();
        return;
      }
      // 移動先がない向きでは表示を出さず、操作できないことを伝える。
      if (!(dx > 0 ? canGoBack(viewTab) : canGoForward(viewTab))) {
        setSwipe(null);
        return;
      }
      const direction = dx > 0 ? "back" : "forward";
      const progress = Math.min(Math.abs(dx) / HISTORY_SWIPE_COMMIT_DISTANCE, 1);
      setSwipe((previous) =>
        previous?.direction === direction && previous.progress === progress
          ? previous
          : { direction, progress },
      );
    },
    [cancel, viewTab],
  );

  const onTouchEndCapture = useCallback(
    (event: TouchEvent<HTMLElement>) => {
      const current = gesture.current;
      cancel();
      if (!current || current.axis !== "horizontal" || event.touches.length !== 0) return;
      const touch = Array.from(event.changedTouches).find(
        (candidate) => candidate.identifier === current.id,
      );
      if (!touch) return;
      const dx = touch.clientX - current.x;
      if (Math.abs(dx) < HISTORY_SWIPE_COMMIT_DISTANCE) return;
      if (dx > 0 && canGoBack(viewTab)) dispatch(tabActions.goBack());
      if (dx < 0 && canGoForward(viewTab)) dispatch(tabActions.goForward());
    },
    [cancel, dispatch, viewTab],
  );

  return {
    handlers: {
      onTouchStartCapture,
      onTouchMoveCapture,
      onTouchEndCapture,
      onTouchCancelCapture: cancel,
    },
    swipe,
  };
}
