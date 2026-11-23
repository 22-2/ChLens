import "src/view/browser/styles/components/MobileHistorySwipeIndicator.css";

import { ArrowLeft, ArrowRight } from "lucide-react";
import type { CSSProperties } from "react";
import type { HistorySwipe } from "src/view/browser/shell/use-mobile-history-gesture";

/** 横スワイプの進捗を画面の端に示し、離すと移動できる状態になったら色とラベルで知らせる。 */
export function MobileHistorySwipeIndicator({ swipe }: { swipe: HistorySwipe }) {
  const Icon = swipe.direction === "back" ? ArrowLeft : ArrowRight;
  const label = swipe.direction === "back" ? "離して戻る" : "離して進む";
  const ready = swipe.progress >= 1;
  return (
    <div
      className={"swipe-nav swipe-nav--" + swipe.direction}
      data-ready={ready ? "true" : "false"}
      style={{ "--swipe-progress": swipe.progress } as CSSProperties}
      role="status"
      aria-live="polite"
    >
      <Icon size={20} aria-hidden="true" />
      {ready ? <span className="swipe-nav__label">{label}</span> : null}
    </div>
  );
}
