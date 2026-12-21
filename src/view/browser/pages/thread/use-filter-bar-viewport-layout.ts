import type { CSSProperties, RefObject } from "react";
import { useLayoutEffect, useRef, useState } from "react";
import { useViewSurface } from "src/view/browser/hooks/use-view-surface";
import { getResizeObserverForWindow } from "src/view/browser/utils/dom";

interface FilterBarViewportLayout {
  barRef: RefObject<HTMLDivElement | null>;
  anchorRef: RefObject<HTMLDivElement | null>;
  /** 画面上端へ移すときの左右位置。スレ上端に置くときは null。 */
  viewportStyle: CSSProperties | null;
  /** 画面上端へ移したあとも本文の位置を保つための余白の高さ。 */
  spacerHeight: number;
}

/**
 * フィルタバーを画面上端へ移すときの位置と、移したあとに残す余白の高さを計る。
 *
 * 変更理由: fixed にすると2ペイン時にペインの境界を越えるため、左右は本文ペインと同じ位置の
 * 余白要素（anchor）から求める。高さは通常の位置で測り、移したあとも同じ高さの余白を残して
 * 下のノーティスや本文が動かないようにする。
 */
export function useFilterBarViewportLayout(enabled: boolean): FilterBarViewportLayout {
  const { window: viewWindow } = useViewSurface();
  const barRef = useRef<HTMLDivElement>(null);
  const anchorRef = useRef<HTMLDivElement>(null);
  const [barHeight, setBarHeight] = useState(0);
  const [horizontal, setHorizontal] = useState<{ left: number; width: number } | null>(null);

  // 高さは通常の位置にあるバーを測る。画面上端へ移した後も同じ高さになるため、常に監視する。
  useLayoutEffect(() => {
    const bar = barRef.current;
    if (!bar) {
      return;
    }
    const measure = () => setBarHeight(bar.offsetHeight);
    measure();
    const ResizeObserverConstructor = getResizeObserverForWindow(viewWindow);
    const observer = ResizeObserverConstructor ? new ResizeObserverConstructor(measure) : null;
    observer?.observe(bar);
    return () => observer?.disconnect();
  }, [viewWindow]);

  useLayoutEffect(() => {
    if (!enabled) {
      setHorizontal(null);
      return;
    }
    const anchor = anchorRef.current;
    if (!anchor) {
      return;
    }
    const measure = () => {
      const rect = anchor.getBoundingClientRect();
      setHorizontal((prev) =>
        prev !== null && prev.left === rect.left && prev.width === rect.width
          ? prev
          : { left: rect.left, width: rect.width },
      );
    };
    measure();
    const ResizeObserverConstructor = getResizeObserverForWindow(viewWindow);
    const observer = ResizeObserverConstructor ? new ResizeObserverConstructor(measure) : null;
    observer?.observe(anchor);
    viewWindow.addEventListener("resize", measure);
    return () => {
      observer?.disconnect();
      viewWindow.removeEventListener("resize", measure);
    };
  }, [enabled, viewWindow]);

  // 左右の位置が決まるまでは通常の位置に置き、バーが一瞬だけ画面の左端へ飛ぶのを防ぐ。
  const viewportStyle =
    enabled && horizontal !== null ? { left: horizontal.left, width: horizontal.width } : null;

  return {
    barRef,
    anchorRef,
    viewportStyle,
    spacerHeight: viewportStyle !== null ? barHeight : 0,
  };
}
