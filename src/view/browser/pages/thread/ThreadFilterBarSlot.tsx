import type { ReactNode } from "react";
import { useFilterBarViewportLayout } from "src/view/browser/pages/thread/use-filter-bar-viewport-layout";
import type { FilterBarPlacement } from "src/view/browser/pages/thread/use-thread-top-bar";

interface ThreadFilterBarSlotProps {
  placement: FilterBarPlacement;
  children: ReactNode;
}

/**
 * フィルタバーをスレ上端に置くか、画面上端へ移すかを切り替える枠。
 *
 * 変更理由: 画面上端へ移すとバーは本文の流れから外れる。同じ高さの余白を残すことで、
 * 下のノーティスや本文の位置を変えないようにする。
 */
export function ThreadFilterBarSlot({ placement, children }: ThreadFilterBarSlotProps) {
  const { barRef, anchorRef, viewportStyle, spacerHeight } = useFilterBarViewportLayout(
    placement === "viewport",
  );
  return (
    <>
      <div
        ref={barRef}
        className={
          viewportStyle !== null
            ? "thread-page__filter-bar thread-page__filter-bar--viewport"
            : "thread-page__filter-bar"
        }
        style={viewportStyle ?? undefined}
      >
        {children}
      </div>
      <div ref={anchorRef} aria-hidden="true" style={{ height: spacerHeight }} />
    </>
  );
}
