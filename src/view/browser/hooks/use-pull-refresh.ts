import { type RefObject, useEffect, useRef, useState } from "react";
import { isTauriAndroidBuild } from "src/app/platform/runtime";
import { getEventTargetElement } from "src/view/browser/utils/dom";
import { isManualRefreshCoolingDown } from "src/view/browser/utils/manual-refresh";

const THRESHOLD = 80;
const MAX_OFFSET = 160;
type PullState = "idle" | "pulling" | "ready" | "refreshing" | "complete" | "error";

/** スクロール端からの一指操作だけを更新に使い、通常スクロールやポップアップを妨げない。 */
export function usePullRefresh({
  containerRef,
  edge,
  enabled,
  loading,
  error,
  scopeKey,
  onRefresh,
}: {
  containerRef: RefObject<HTMLElement | null>;
  edge: "top" | "bottom";
  enabled: boolean;
  loading: boolean;
  error: unknown;
  scopeKey: string;
  onRefresh: () => boolean | void;
}): { state: PullState; progress: number } {
  const [state, setState] = useState<PullState>("idle");
  const [progress, setProgress] = useState(0);
  const gesture = useRef<{ x: number; y: number; id: number; pulling: boolean } | null>(null);
  const pending = useRef(false);
  const sawLoading = useRef(false);
  const latest = useRef({ loading, error, onRefresh });
  latest.current = { loading, error, onRefresh };

  useEffect(() => {
    if (!pending.current) return;
    if (loading) {
      sawLoading.current = true;
      return;
    }
    if (!sawLoading.current) return;
    pending.current = false;
    setState(error ? "error" : "complete");
    const timer = window.setTimeout(() => setState("idle"), 1400);
    return () => window.clearTimeout(timer);
  }, [loading, error]);

  useEffect(() => {
    const container = containerRef.current;
    if (!enabled || !isTauriAndroidBuild() || !container) return;
    container.classList.add("pull-refresh-container");
    const release = () => {
      container.classList.remove("pull-refresh-container--dragging");
      container.style.removeProperty("--pull-refresh-offset");
    };
    const reset = () => {
      gesture.current = null;
      release();
      setProgress(0);
      if (!pending.current) setState("idle");
    };
    const start = (event: TouchEvent) => {
      if (
        event.touches.length !== 1 ||
        latest.current.loading ||
        isManualRefreshCoolingDown(scopeKey)
      )
        return;
      const target = getEventTargetElement(
        event.target,
        container.ownerDocument.defaultView ?? window,
      );
      if (
        target?.closest(
          '[data-popup="true"], .context-menu, .mini-window, input, textarea, select, [contenteditable]',
        )
      )
        return;
      const touch = event.touches[0];
      gesture.current = {
        x: touch.clientX,
        y: touch.clientY,
        id: touch.identifier,
        pulling: false,
      };
    };
    const move = (event: TouchEvent) => {
      const origin = gesture.current;
      if (!origin || event.touches.length !== 1) {
        reset();
        return;
      }
      const touch = event.touches[0];
      if (touch.identifier !== origin.id) {
        reset();
        return;
      }
      const dx = touch.clientX - origin.x;
      const dy = touch.clientY - origin.y;
      const distance = edge === "top" ? dy : -dy;
      const atEdge =
        edge === "top"
          ? container.scrollTop <= 1
          : container.scrollTop + container.clientHeight >= container.scrollHeight - 1;
      if (!origin.pulling && (distance <= 0 || !atEdge || Math.abs(dx) > Math.abs(dy))) {
        gesture.current = null;
        return;
      }
      if (distance < 8 && !origin.pulling) return;
      origin.pulling = true;
      if (event.cancelable) event.preventDefault();
      // スクロール位置を変えずに表示領域ごと動かし、仮想リストの位置計算との競合を避ける。
      const offset = Math.min(Math.max(distance, 0) * 0.5, MAX_OFFSET);
      container.classList.add("pull-refresh-container--dragging");
      container.style.setProperty(
        "--pull-refresh-offset",
        `0 ${edge === "top" ? offset : -offset}px`,
      );
      const next = Math.max(0, Math.min(distance / THRESHOLD, 1));
      setProgress(next);
      setState(next >= 1 ? "ready" : "pulling");
    };
    const end = (event: TouchEvent) => {
      const origin = gesture.current;
      if (!origin || !origin.pulling) {
        reset();
        return;
      }
      const touch = Array.from(event.changedTouches).find((item) => item.identifier === origin.id);
      const distance = touch
        ? edge === "top"
          ? touch.clientY - origin.y
          : origin.y - touch.clientY
        : 0;
      gesture.current = null;
      release();
      setProgress(0);
      if (distance < THRESHOLD || latest.current.loading || isManualRefreshCoolingDown(scopeKey)) {
        setState("idle");
        return;
      }
      pending.current = true;
      sawLoading.current = false;
      setState("refreshing");
      if (latest.current.onRefresh() === false) {
        pending.current = false;
        setState("idle");
      }
    };
    container.addEventListener("touchstart", start, { passive: true });
    container.addEventListener("touchmove", move, { passive: false });
    container.addEventListener("touchend", end);
    container.addEventListener("touchcancel", reset);
    return () => {
      container.removeEventListener("touchstart", start);
      container.removeEventListener("touchmove", move);
      container.removeEventListener("touchend", end);
      container.removeEventListener("touchcancel", reset);
      gesture.current = null;
      release();
      container.classList.remove("pull-refresh-container");
    };
  }, [containerRef, edge, enabled, scopeKey]);
  return { state, progress };
}
