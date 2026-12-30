import { type RefObject, useEffect, useRef } from "react";
import { useLatestRef } from "src/view/browser/hooks/use-latest-ref";
import { useViewSurface } from "src/view/browser/hooks/use-view-surface";
import { SCROLL_JUMP_EVENT } from "src/view/browser/utils/scroll-jump-event";
import { requestScrollToEnd } from "src/view/browser/utils/scroll-to-end-request";

import { type ArchiveReplayPosition, useArchiveReplayPositionStore } from "./position-store";

const SCROLL_KEYS = new Set(["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "]);
/** 操作の後、この時間内に画面が動いたら、その操作によるスクロールとみなす。 */
const INPUT_WINDOW_MS = 400;

interface UseReplayAutoScrollOptions {
  /** このスレ画面が再生位置を表示する専用タブなら、その位置。それ以外はnull。 */
  position: ArchiveReplayPosition | null;
  /** 表示中で、レスの読み込みと読み位置の復元が終わっているか。 */
  ready: boolean;
  /** ポップアップを読む間など、画面を動かさずに待つか。 */
  suspended: boolean;
  /** 再生位置の線より上にあるレスの数。 */
  boundary: number;
  /** ライブ再現で、画面が末尾にあり新しいレスへ追従できるか。 */
  isAtLiveEdge: boolean;
  scrollContainerRef: RefObject<HTMLElement | null>;
  scrollToLine: () => void;
  isLineInView: () => boolean;
}

function pauseScroll(): void {
  useArchiveReplayPositionStore.setState({ scrollPaused: true });
}

/**
 * 過去実況の再生位置へ画面を自動で動かし、利用者がスクロールしたら止める。
 *
 * 変更理由: 以前は再生位置がレスをまたぐたびに画面を線へ戻していたため、再生したまま
 * 先のレスを探せなかった。再生は続けたまま、スクロールだけを止められるようにする。
 *
 * - 再生位置バー: 線がレスをまたぐたびに画面の中央へ動かす。
 * - ライブ再現: 新しいレスへの追従は useAutoFollowScroll が行うため、ここでは停止の判定と、
 *   「再生位置へ戻る」で末尾へ動かす処理だけを持つ。
 */
export function useReplayAutoScroll({
  position,
  ready,
  suspended,
  boundary,
  isAtLiveEdge,
  scrollContainerRef,
  scrollToLine,
  isLineInView,
}: UseReplayAutoScrollOptions): void {
  const { window: viewWindow } = useViewSurface();
  const scrollPaused = useArchiveReplayPositionStore((state) => state.scrollPaused);
  const revealRequested = useArchiveReplayPositionStore((state) => state.revealRequested);
  const isLive = position?.followMode === "live";
  const isShown = position !== null && ready;
  const isAutoScrollEnabled = isShown && position.autoScroll !== false;
  const threadUrl = position?.threadUrl;

  // ホイールやキーなど、画面を直接動かす操作の時刻。
  const scrollInputAtRef = useRef(-Infinity);
  // クリックなど、結果として画面が動くことがある操作の時刻（ミニマップ、ページ内検索など）。
  const interactionAtRef = useRef(-Infinity);
  const latestRef = useLatestRef({ scrollToLine, isLineInView, isAtLiveEdge });

  const shouldFollowLine = isAutoScrollEnabled && !isLive && !scrollPaused && !suspended;
  useEffect(() => {
    if (!shouldFollowLine) return;
    // 秒表示だけの更新では動かさず、線の位置が変わった時に、その描画を待ってから動かす。
    const frame = viewWindow.requestAnimationFrame(() => {
      if (viewWindow.performance.now() - scrollInputAtRef.current < INPUT_WINDOW_MS) {
        // 流れの速いスレでも、動かし始めた画面を線へ引き戻さない。
        pauseScroll();
        return;
      }
      latestRef.current.scrollToLine();
    });
    return () => viewWindow.cancelAnimationFrame(frame);
  }, [boundary, latestRef, shouldFollowLine, threadUrl, viewWindow]);

  const shouldReveal = isShown && revealRequested && !suspended;
  useEffect(() => {
    if (!shouldReveal) return;
    // 「再生位置へ戻る」を押した操作そのものを、画面を動かした操作と取り違えない。
    scrollInputAtRef.current = -Infinity;
    interactionAtRef.current = -Infinity;
    const frame = viewWindow.requestAnimationFrame(() => {
      const container = scrollContainerRef.current;
      if (!container) return;
      if (isLive) requestScrollToEnd(container, viewWindow);
      else latestRef.current.scrollToLine();
      useArchiveReplayPositionStore.setState({ revealRequested: false });
    });
    return () => viewWindow.cancelAnimationFrame(frame);
  }, [isLive, latestRef, scrollContainerRef, shouldReveal, threadUrl, viewWindow]);

  const shouldWatchScroll = isAutoScrollEnabled && !scrollPaused;
  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!shouldWatchScroll || !container) return;
    const isRecent = (at: number) => viewWindow.performance.now() - at < INPUT_WINDOW_MS;
    const markScrollInput = (event: Event) => {
      // ポップアップの中のスクロールは、スレの画面を動かす操作ではない。
      if ((event.target as Element | null)?.closest?.('[data-popup="true"]')) return;
      scrollInputAtRef.current = viewWindow.performance.now();
    };
    const markInteraction = () => {
      interactionAtRef.current = viewWindow.performance.now();
    };
    const markDrag = (event: PointerEvent) => {
      if (event.buttons !== 0) markInteraction();
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (SCROLL_KEYS.has(event.key)) markScrollInput(event);
      else markInteraction();
    };
    const pauseUnlessAtLiveEdge = () => {
      // ライブ再現で末尾から離れたことは、下の追従の判定で分かる。
      if (!isLive || !latestRef.current.isAtLiveEdge) pauseScroll();
    };
    const handleScrollbarPress = (event: PointerEvent) => {
      // スクロールバーのドラッグ中は移動のイベントが届かないため、押した時点で止める。
      if (event.target === container && event.offsetX >= container.clientWidth) {
        pauseUnlessAtLiveEdge();
      }
    };
    const handleScroll = () => {
      if (isRecent(scrollInputAtRef.current)) {
        pauseUnlessAtLiveEdge();
        return;
      }
      // ミニマップやページ内検索などで線から離れた場合。自動スクロールや、レスの高さの補正による
      // 移動では止めないよう、直前に操作があったときだけ判定する。
      if (!isLive && isRecent(interactionAtRef.current) && !latestRef.current.isLineInView()) {
        pauseScroll();
      }
    };
    const passive = { passive: true };
    const capture = { capture: true, passive: true };
    container.addEventListener("wheel", markScrollInput, passive);
    container.addEventListener("touchmove", markScrollInput, passive);
    container.addEventListener("pointerdown", handleScrollbarPress, passive);
    container.addEventListener(SCROLL_JUMP_EVENT, pauseUnlessAtLiveEdge);
    container.addEventListener("scroll", handleScroll, passive);
    // 画面を動かす側の処理より先に時刻を控えるため、captureで受ける。
    viewWindow.addEventListener("pointerdown", markInteraction, capture);
    viewWindow.addEventListener("pointermove", markDrag, capture);
    viewWindow.addEventListener("click", markInteraction, capture);
    viewWindow.addEventListener("keydown", handleKeyDown, capture);
    return () => {
      container.removeEventListener("wheel", markScrollInput);
      container.removeEventListener("touchmove", markScrollInput);
      container.removeEventListener("pointerdown", handleScrollbarPress);
      container.removeEventListener(SCROLL_JUMP_EVENT, pauseUnlessAtLiveEdge);
      container.removeEventListener("scroll", handleScroll);
      viewWindow.removeEventListener("pointerdown", markInteraction, capture);
      viewWindow.removeEventListener("pointermove", markDrag, capture);
      viewWindow.removeEventListener("click", markInteraction, capture);
      viewWindow.removeEventListener("keydown", handleKeyDown, capture);
    };
  }, [isLive, latestRef, scrollContainerRef, shouldWatchScroll, viewWindow]);

  const wasAtLiveEdgeRef = useRef(false);
  const wasSuspendedRef = useRef(false);
  const isLiveScrollEnabled = isAutoScrollEnabled && isLive;
  useEffect(() => {
    if (!isLiveScrollEnabled) {
      // 読み込み中や非表示の間は末尾の判定が外れるため、離れたとは数えない。
      wasAtLiveEdgeRef.current = false;
      wasSuspendedRef.current = false;
      return;
    }
    if (suspended) {
      wasSuspendedRef.current = true;
      return;
    }
    const wasSuspended = wasSuspendedRef.current;
    wasSuspendedRef.current = false;
    if (isAtLiveEdge) {
      wasAtLiveEdgeRef.current = true;
      // 通常のスレと同じく、末尾まで戻ったら追従を再開する。
      useArchiveReplayPositionStore.setState({ scrollPaused: false });
      return;
    }
    if (!wasAtLiveEdgeRef.current) return;
    wasAtLiveEdgeRef.current = false;
    if (wasSuspended && !useArchiveReplayPositionStore.getState().scrollPaused) {
      // ポップアップを読む間に増えたレスで末尾から離れただけなので、閉じたら追いつく。
      useArchiveReplayPositionStore.setState({ revealRequested: true });
      return;
    }
    pauseScroll();
  }, [isAtLiveEdge, isLiveScrollEnabled, suspended, threadUrl]);
}
