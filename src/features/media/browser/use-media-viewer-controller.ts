import {
  type MouseEvent as ReactMouseEvent,
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createLogger } from "src/app/logger";
import { platformDownloadManager } from "src/app/platform/DownloadManager";
import { isTauriRuntime } from "src/app/platform/runtime";
import { isTauriAndroidBuild } from "src/app/platform/runtime";
import { useToast } from "src/view/browser/hooks/use-toast";
import { useViewSurface } from "src/view/browser/hooks/use-view-surface";
import { copyPngImageWithNotice } from "src/view/browser/utils/clipboard";
import { requestExternalLink } from "src/view/browser/utils/external-link";

import { deleteImgurImage } from "../application/imgur-deletehash";
import { getImageDownloadFilename, saveMediaImage } from "./image-save";
import { createViewerClipboardPng } from "./media-viewer-copy";
import { getPinchScale, getSwipeNavigationDelta, isViewerZoomed } from "./media-viewer-touch";
import type { ViewerState } from "./media-viewer-types";
import {
  approachViewerTransform,
  isViewerTransformSettled,
  type ViewerTransform,
} from "./media-viewer-zoom";
import { useImgurDeletableImage } from "./use-imgur-deletable-image";
import { useMediaViewerPreload } from "./use-media-viewer-preload";
import { useMediaViewerStore } from "./use-media-viewer-store";

const logger = createLogger("media");

interface ViewerSize {
  width: number;
  height: number;
}

interface ViewerPoint {
  x: number;
  y: number;
}

export interface MediaViewerProps {
  viewer: ViewerState;
  viewerStageRef: RefObject<HTMLDivElement | null>;
  viewerCanvasRef: RefObject<HTMLDivElement | null>;
  viewerImageRef: RefObject<HTMLImageElement | null>;
  canNavigateViewerPrev: boolean;
  canNavigateViewerNext: boolean;
  isLoading: boolean;
  onOverlayClick: () => void;
  onChromeClick: (event: ReactMouseEvent<HTMLDivElement>) => void;
  onNavigatePrev: () => void;
  onNavigateNext: () => void;
  onZoomOut: () => void;
  onZoomReset: () => void;
  onZoomIn: () => void;
  onSave: () => void;
  onSaveAllImages: () => void;
  isSavingAllImages: boolean;
  onCopy: () => void;
  canDeleteImage: boolean;
  onDeleteImage: () => void;
  onClose: () => void;
  onImageLoad: () => void;
  onImageError: () => void;
}

function getViewerStageViewportSize(stage: HTMLDivElement): ViewerSize {
  const styles = (stage.ownerDocument.defaultView ?? window).getComputedStyle(stage);
  const borderX =
    Number.parseFloat(styles.borderLeftWidth || "0") +
    Number.parseFloat(styles.borderRightWidth || "0");
  const borderY =
    Number.parseFloat(styles.borderTopWidth || "0") +
    Number.parseFloat(styles.borderBottomWidth || "0");

  // border-box 基準で安定したサイズを取り、スクロールバー由来の揺れを避ける。
  const rect = stage.getBoundingClientRect();

  return {
    width: Math.max(1, Math.round(rect.width - borderX)),
    height: Math.max(1, Math.round(rect.height - borderY)),
  };
}

function isSameViewerSize(current: ViewerSize | null, next: ViewerSize): boolean {
  return current?.width === next.width && current?.height === next.height;
}

function getViewerStageCenter(size: ViewerSize): ViewerPoint {
  return { x: size.width / 2, y: size.height / 2 };
}

function getPointWithinStage(stage: HTMLDivElement, clientX: number, clientY: number): ViewerPoint {
  const rect = stage.getBoundingClientRect();
  const styles = (stage.ownerDocument.defaultView ?? window).getComputedStyle(stage);
  const borderLeft = Number.parseFloat(styles.borderLeftWidth || "0");
  const borderTop = Number.parseFloat(styles.borderTopWidth || "0");

  return {
    x: clientX - rect.left - borderLeft,
    y: clientY - rect.top - borderTop,
  };
}

export function useMediaViewerController(
  scopeId: string,
  surfaceKey: object | null = null,
): MediaViewerProps | null {
  // 変更理由: 書き込み別窓でもキー操作・ドラッグ・リサイズのイベントを
  // ビューアが表示されている窓で受け取り、メイン窓への誤登録を防ぐ。
  const viewSurface = useViewSurface();
  const { window: viewWindow } = viewSurface;
  const toast = useToast();
  const [isSavingAllImages, setIsSavingAllImages] = useState(false);
  const viewer = useMediaViewerStore((state) =>
    state.viewerScopeId === scopeId ? state.viewer : null,
  );
  const viewerScale = useMediaViewerStore((state) =>
    state.viewerScopeId === scopeId ? state.viewerScale : 1,
  );
  const isLoading = useMediaViewerStore((state) =>
    state.viewerScopeId === scopeId ? state.isLoading : false,
  );
  const closeViewer = useMediaViewerStore((state) => state.closeViewer);
  const navigateViewer = useMediaViewerStore((state) => state.navigateViewer);
  const zoomIn = useMediaViewerStore((state) => state.zoomIn);
  const zoomOut = useMediaViewerStore((state) => state.zoomOut);
  const resetScale = useMediaViewerStore((state) => state.resetScale);
  const setScale = useMediaViewerStore((state) => state.setScale);
  const zoomByWheel = useMediaViewerStore((state) => state.zoomByWheel);
  const setImageLoading = useMediaViewerStore((state) => state.setImageLoading);
  const closeViewerForScope = useCallback(() => closeViewer(scopeId), [closeViewer, scopeId]);
  const canDeleteImage = useImgurDeletableImage(viewer?.label ?? null);
  useMediaViewerPreload(viewer, isLoading, viewWindow);

  useEffect(() => {
    return () => {
      // 変更理由: スレッド画面を離れても共有ストアの画像だけが残ると、
      // 同じスレッドを開き直した時に前回のビューアーが再表示されるため、
      // 破棄されたスレッドの所有分だけを解放する。
      closeViewerForScope();
    };
  }, [closeViewerForScope]);

  const viewerStageRef = useRef<HTMLDivElement>(null);
  const viewerCanvasRef = useRef<HTMLDivElement>(null);
  const viewerImageRef = useRef<HTMLImageElement>(null);
  const viewerBaseSizeRef = useRef<ViewerSize | null>(null);
  const viewerStageSizeRef = useRef<ViewerSize | null>(null);
  const viewerPanRef = useRef<ViewerPoint>({ x: 0, y: 0 });
  const viewerScaleRef = useRef(1);
  const currentTransformRef = useRef<ViewerTransform | null>(null);
  const animationFrameRef = useRef<{
    window: Window;
    canvas: HTMLDivElement;
    id: number;
  } | null>(null);
  const animationGoalRef = useRef<ViewerTransform | null>(null);
  const paintedSurfaceRef = useRef<{ canvas: HTMLDivElement; window: Window } | null>(null);
  const zoomPivotRef = useRef<ViewerPoint | null>(null);
  const panStateRef = useRef<{
    active: boolean;
    startPointer: ViewerPoint;
    startPan: ViewerPoint;
  }>({
    active: false,
    startPointer: { x: 0, y: 0 },
    startPan: { x: 0, y: 0 },
  });

  const stopViewerAnimation = useCallback(() => {
    const frame = animationFrameRef.current;
    if (frame) {
      frame.window.cancelAnimationFrame(frame.id);
      animationFrameRef.current = null;
    }
  }, []);

  const renderViewerTransform = useCallback(
    (animate = false) => {
      const canvas = viewerCanvasRef.current;
      const baseSize = viewerBaseSizeRef.current;
      if (!canvas || !baseSize) {
        return;
      }

      canvas.style.width = `${baseSize.width}px`;
      canvas.style.height = `${baseSize.height}px`;
      const goal: ViewerTransform = { ...viewerPanRef.current, scale: viewerScaleRef.current };
      animationGoalRef.current = goal;
      const animationWindow = canvas.ownerDocument.defaultView ?? window;
      const paint = (view: ViewerTransform) => {
        currentTransformRef.current = view;
        paintedSurfaceRef.current = { canvas, window: animationWindow };
        canvas.style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.scale})`;
      };

      if (
        !animate ||
        !currentTransformRef.current ||
        animationWindow.matchMedia?.("(prefers-reduced-motion: reduce)").matches
      ) {
        stopViewerAnimation();
        paint(goal);
        return;
      }

      // 連続入力では目標だけ更新する。予約と時計を作り直すと描画が入力に追いつかない。
      const pending = animationFrameRef.current;
      if (pending?.canvas === canvas && pending.window === animationWindow) return;
      stopViewerAnimation();

      // 目標と描画中の状態を分け、連続入力でも表示中の位置から滑らかに追従させる。
      // 別窓へ移動した後は、その窓の時計と描画フレームを使う。
      let last = animationWindow.performance.now();
      const step = (now: number) => {
        animationFrameRef.current = null;
        const current = currentTransformRef.current;
        const target = animationGoalRef.current;
        if (!current || !target) return;
        const next = approachViewerTransform(current, target, now - last);
        last = now;
        if (isViewerTransformSettled(next, target)) {
          paint(target);
          return;
        }
        paint(next);
        animationFrameRef.current = {
          window: animationWindow,
          canvas,
          id: animationWindow.requestAnimationFrame(step),
        };
      };
      animationFrameRef.current = {
        window: animationWindow,
        canvas,
        id: animationWindow.requestAnimationFrame(step),
      };
    },
    [stopViewerAnimation],
  );

  useLayoutEffect(() => {
    // Portalの付け替えや破棄後に、古い窓・画像へ描画し続けないようにする。
    return stopViewerAnimation;
  }, [stopViewerAnimation, surfaceKey, viewWindow]);

  const centerViewer = useCallback((stageSize: ViewerSize, baseSize: ViewerSize) => {
    const scale = viewerScaleRef.current;
    const stageCenter = getViewerStageCenter(stageSize);
    viewerPanRef.current = {
      x: stageCenter.x - (baseSize.width * scale) / 2,
      y: stageCenter.y - (baseSize.height * scale) / 2,
    };
  }, []);

  const measureViewerLayout = useCallback(() => {
    const stage = viewerStageRef.current;
    const image = viewerImageRef.current;
    if (
      !stage ||
      !image ||
      // img.src が切り替わった直後は前の画像の naturalWidth/naturalHeight が残っていることがある。
      // image.complete が false の間は旧画像の寸法で誤ったレイアウトを組んでしまうため、
      // 必ず読み込み完了（onLoad 発火済み）を確認してから計算する。
      !image.complete ||
      image.naturalWidth <= 0 ||
      image.naturalHeight <= 0
    ) {
      return;
    }

    const nextStageSize = getViewerStageViewportSize(stage);
    const fitRatio = Math.min(
      1,
      nextStageSize.width / image.naturalWidth,
      nextStageSize.height / image.naturalHeight,
    );

    const nextBaseSize: ViewerSize = {
      width: Math.max(1, Math.round(image.naturalWidth * fitRatio)),
      height: Math.max(1, Math.round(image.naturalHeight * fitRatio)),
    };

    const previousStageSize = viewerStageSizeRef.current;
    const previousBaseSize = viewerBaseSizeRef.current;

    if (
      isSameViewerSize(previousStageSize, nextStageSize) &&
      isSameViewerSize(previousBaseSize, nextBaseSize)
    ) {
      // 寸法が変わらないRO通知では補間を維持する。別窓の新しい描画面だけは描き直す。
      const canvas = viewerCanvasRef.current;
      const painted = paintedSurfaceRef.current;
      if (
        canvas &&
        (painted?.canvas !== canvas ||
          painted.window !== (canvas.ownerDocument.defaultView ?? window))
      ) {
        renderViewerTransform();
      }
      return;
    }

    viewerStageSizeRef.current = nextStageSize;
    viewerBaseSizeRef.current = nextBaseSize;

    if (!previousStageSize || !previousBaseSize) {
      centerViewer(nextStageSize, nextBaseSize);
      renderViewerTransform();
      return;
    }

    // リサイズ時は viewport 中央に見えていた画像上の点を維持し、
    // 半画面化や分割表示でも「勝手に別の場所へ飛ぶ」違和感を減らす。
    const previousStageCenter = getViewerStageCenter(previousStageSize);
    const nextStageCenter = getViewerStageCenter(nextStageSize);
    const scaledPreviousWidth = previousBaseSize.width * viewerScaleRef.current;
    const scaledPreviousHeight = previousBaseSize.height * viewerScaleRef.current;
    const focusRatioX =
      scaledPreviousWidth > 0
        ? (previousStageCenter.x - viewerPanRef.current.x) / scaledPreviousWidth
        : 0.5;
    const focusRatioY =
      scaledPreviousHeight > 0
        ? (previousStageCenter.y - viewerPanRef.current.y) / scaledPreviousHeight
        : 0.5;

    viewerPanRef.current = {
      x: nextStageCenter.x - focusRatioX * nextBaseSize.width * viewerScaleRef.current,
      y: nextStageCenter.y - focusRatioY * nextBaseSize.height * viewerScaleRef.current,
    };
    renderViewerTransform();
  }, [centerViewer, renderViewerTransform]);

  const setZoomPivotToStageCenter = useCallback(() => {
    const stageSize = viewerStageSizeRef.current;
    if (!stageSize) {
      return;
    }
    zoomPivotRef.current = getViewerStageCenter(stageSize);
  }, []);

  const resetViewerSurface = useCallback(() => {
    stopViewerAnimation();
    currentTransformRef.current = null;
    animationGoalRef.current = null;
    paintedSurfaceRef.current = null;
    viewerBaseSizeRef.current = null;
    viewerStageSizeRef.current = null;
    viewerPanRef.current = { x: 0, y: 0 };
    viewerScaleRef.current = 1;
    zoomPivotRef.current = null;
    panStateRef.current = {
      active: false,
      startPointer: { x: 0, y: 0 },
      startPan: { x: 0, y: 0 },
    };

    viewerStageRef.current?.classList.remove("media-viewer__stage--panning");

    const canvas = viewerCanvasRef.current;
    if (!canvas) {
      return;
    }

    canvas.style.removeProperty("width");
    canvas.style.removeProperty("height");
    canvas.style.removeProperty("transform");
  }, [stopViewerAnimation]);

  useLayoutEffect(() => {
    // src 切り替え直後の1フレームで旧transformが見えると拡大ちらつきになるため、
    // paint前にサーフェス状態を初期化してから次画像の描画に入る。
    resetViewerSurface();
  }, [resetViewerSurface, viewer?.src]);

  useEffect(() => {
    if (!viewer) {
      return;
    }

    const stage = viewerStageRef.current;
    if (!stage) {
      return;
    }

    measureViewerLayout();

    if (typeof ResizeObserver !== "undefined") {
      const observer = new ResizeObserver(() => {
        measureViewerLayout();
      });
      observer.observe(stage);
      return () => observer.disconnect();
    }

    viewWindow.addEventListener("resize", measureViewerLayout);
    return () => viewWindow.removeEventListener("resize", measureViewerLayout);
  }, [measureViewerLayout, surfaceKey, viewer, viewWindow]);

  useLayoutEffect(() => {
    if (!viewer) {
      return;
    }

    const stageSize = viewerStageSizeRef.current;
    if (stageSize && viewerBaseSizeRef.current) {
      // 描画途中の倍率ではなく前回の目標倍率から位置を計算し、連続入力を累積する。
      // ズーム中心にある画像上の点を固定し、ホイール操作で注目箇所がずれないようにする。
      const pivot = zoomPivotRef.current ?? getViewerStageCenter(stageSize);
      const ratio = viewerScale / viewerScaleRef.current;
      viewerPanRef.current = {
        x: pivot.x - (pivot.x - viewerPanRef.current.x) * ratio,
        y: pivot.y - (pivot.y - viewerPanRef.current.y) * ratio,
      };
    }
    viewerScaleRef.current = viewerScale;
    zoomPivotRef.current = null;
    renderViewerTransform(true);
  }, [renderViewerTransform, viewer, viewerScale]);

  useEffect(() => {
    if (!viewer) {
      return;
    }

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        // ビューアを先に閉じ、背後の書き込み画面やポップアップまで閉じない。
        event.preventDefault();
        event.stopPropagation();
        closeViewerForScope();
      } else if (event.key === "ArrowLeft") {
        navigateViewer(-1);
      } else if (event.key === "ArrowRight") {
        navigateViewer(1);
      }
    };

    viewWindow.addEventListener("keydown", onKeyDown, true);
    return () => viewWindow.removeEventListener("keydown", onKeyDown, true);
  }, [closeViewerForScope, navigateViewer, viewer, viewWindow]);

  useEffect(() => {
    if (!viewer) {
      return;
    }

    const stage = viewerStageRef.current;
    if (!stage) {
      return;
    }

    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      zoomPivotRef.current = getPointWithinStage(stage, event.clientX, event.clientY);
      zoomByWheel(event.deltaY);
    };

    stage.addEventListener("wheel", onWheel, { passive: false });
    return () => stage.removeEventListener("wheel", onWheel);
  }, [surfaceKey, viewer, zoomByWheel]);

  useEffect(() => {
    if (!viewer) {
      return;
    }

    const stage = viewerStageRef.current;
    if (!stage) {
      return;
    }

    const onMouseDown = (event: MouseEvent) => {
      if (event.button !== 0 && event.button !== 1) {
        return;
      }

      event.preventDefault();
      panStateRef.current = {
        active: true,
        startPointer: { x: event.clientX, y: event.clientY },
        startPan: { ...viewerPanRef.current },
      };
      stage.classList.add("media-viewer__stage--panning");
    };

    const onMouseMove = (event: globalThis.MouseEvent) => {
      if (!panStateRef.current.active) {
        return;
      }

      viewerPanRef.current = {
        x: panStateRef.current.startPan.x + (event.clientX - panStateRef.current.startPointer.x),
        y: panStateRef.current.startPan.y + (event.clientY - panStateRef.current.startPointer.y),
      };
      renderViewerTransform();
    };

    const onMouseUp = (event: globalThis.MouseEvent) => {
      if ((event.button !== 0 && event.button !== 1) || !panStateRef.current.active) {
        return;
      }

      panStateRef.current.active = false;
      stage.classList.remove("media-viewer__stage--panning");
    };

    stage.addEventListener("mousedown", onMouseDown);
    viewWindow.addEventListener("mousemove", onMouseMove);
    viewWindow.addEventListener("mouseup", onMouseUp);
    return () => {
      stage.removeEventListener("mousedown", onMouseDown);
      viewWindow.removeEventListener("mousemove", onMouseMove);
      viewWindow.removeEventListener("mouseup", onMouseUp);
      stage.classList.remove("media-viewer__stage--panning");
    };
  }, [renderViewerTransform, surfaceKey, viewer, viewWindow]);

  useEffect(() => {
    // スマホはボタンを持たないため、ピンチで拡大縮小し、上下スワイプで前後の画像へ移る。
    if (!viewer || !isTauriAndroidBuild()) {
      return;
    }
    const stage = viewerStageRef.current;
    if (!stage) {
      return;
    }

    type Mode = "none" | "swipe" | "pan" | "pinch";
    let mode: Mode = "none";
    // ピンチ後に指が1本残っても、前後移動と誤認しないよう目印を残す。
    let pinched = false;
    let start: ViewerPoint = { x: 0, y: 0 };
    let startPan: ViewerPoint = { x: 0, y: 0 };
    let last: ViewerPoint = { x: 0, y: 0 };
    let pinchStartDistance = 0;
    let pinchStartScale = 1;
    // 2本指の中点は、ピンチ中に動いた分を画像の移動へ回すための基準になる。
    let pinchMidpoint: ViewerPoint = { x: 0, y: 0 };

    const distanceBetween = (touches: TouchList) =>
      Math.hypot(touches[0].clientX - touches[1].clientX, touches[0].clientY - touches[1].clientY);
    const midpointBetween = (touches: TouchList): ViewerPoint => ({
      x: (touches[0].clientX + touches[1].clientX) / 2,
      y: (touches[0].clientY + touches[1].clientY) / 2,
    });

    // ピンチ後に残った指で、拡大中の画像を動かし始める。
    const beginPan = (point: Touch) => {
      mode = "pan";
      start = { x: point.clientX, y: point.clientY };
      last = start;
      startPan = { ...viewerPanRef.current };
    };

    const onTouchStart = (event: TouchEvent) => {
      if (event.touches.length >= 2) {
        mode = "pinch";
        pinched = true;
        pinchStartDistance = distanceBetween(event.touches);
        pinchStartScale = useMediaViewerStore.getState().viewerScale;
        pinchMidpoint = midpointBetween(event.touches);
        return;
      }
      pinched = false;
      const point = event.touches[0];
      start = { x: point.clientX, y: point.clientY };
      last = start;
      if (isViewerZoomed(viewerScaleRef.current)) {
        // 拡大中は上下スワイプを前後移動に使わず、画像の移動に使う。
        mode = "pan";
        startPan = { ...viewerPanRef.current };
      } else {
        mode = "swipe";
      }
    };

    const onTouchMove = (event: TouchEvent) => {
      // ブラウザ標準のスクロールやズームに奪われないよう、ここで操作を引き取る。
      if (event.cancelable) event.preventDefault();
      if (mode === "pinch" && event.touches.length >= 2) {
        const midpoint = midpointBetween(event.touches);
        // 中点が動いた分は、指で掴んでいる画像の移動として先に反映する。
        viewerPanRef.current = {
          x: viewerPanRef.current.x + midpoint.x - pinchMidpoint.x,
          y: viewerPanRef.current.y + midpoint.y - pinchMidpoint.y,
        };
        pinchMidpoint = midpoint;
        renderViewerTransform(true);
        // 2本指の中点を拡大縮小の中心にして、注目箇所がずれないようにする。
        zoomPivotRef.current = getPointWithinStage(stage, midpoint.x, midpoint.y);
        setScale(
          getPinchScale(pinchStartScale, pinchStartDistance, distanceBetween(event.touches)),
        );
        return;
      }
      const point = event.touches[0];
      if (!point) return;
      last = { x: point.clientX, y: point.clientY };
      if (mode === "pan") {
        viewerPanRef.current = {
          x: startPan.x + last.x - start.x,
          y: startPan.y + last.y - start.y,
        };
        renderViewerTransform();
      }
    };

    const onTouchEnd = (event: TouchEvent) => {
      if (event.touches.length > 0) {
        // ピンチで拡大した後に1本だけ残った指は、そのまま画像の移動に使う。
        if (
          mode === "pinch" &&
          event.touches.length === 1 &&
          isViewerZoomed(useMediaViewerStore.getState().viewerScale)
        ) {
          beginPan(event.touches[0]);
          return;
        }
        // それ以外で指が残っている間は、新しい操作として扱わない。
        mode = "none";
        return;
      }
      const finished = mode;
      mode = "none";
      if (finished !== "swipe" || pinched) return;
      const point = event.changedTouches[0];
      const end = point ? { x: point.clientX, y: point.clientY } : last;
      const delta = getSwipeNavigationDelta(end.x - start.x, end.y - start.y);
      if (delta !== 0) navigateViewer(delta);
    };

    const onTouchCancel = () => {
      mode = "none";
    };

    stage.addEventListener("touchstart", onTouchStart, { passive: true });
    stage.addEventListener("touchmove", onTouchMove, { passive: false });
    stage.addEventListener("touchend", onTouchEnd);
    stage.addEventListener("touchcancel", onTouchCancel);
    return () => {
      stage.removeEventListener("touchstart", onTouchStart);
      stage.removeEventListener("touchmove", onTouchMove);
      stage.removeEventListener("touchend", onTouchEnd);
      stage.removeEventListener("touchcancel", onTouchCancel);
    };
  }, [navigateViewer, renderViewerTransform, setScale, surfaceKey, viewer]);

  if (!viewer) {
    return null;
  }

  const saveViewerImage = async () => {
    try {
      await platformDownloadManager.save(viewer.src, getImageDownloadFilename(viewer.src));
      if (isTauriRuntime()) {
        // メディアビューア表示中でも結果が分かるよう、共通Toast（ビューアより高いz順）で通知する。
        toast.success("画像をダウンロードしました");
      }
    } catch (error) {
      logger.error("画像の保存に失敗しました", { url: viewer.src, error });
      if (isTauriRuntime()) {
        toast.error("画像をダウンロードできませんでした");
      }
      // Tauri版では外部ブラウザへのフォールバックもWebView制約で失敗するため、
      // 取得失敗をログへ残して、意図しない別ウィンドウを開かない。
      if (!isTauriRuntime()) {
        // 保存失敗時の代替起動も、通常のリンクと同じ承認経路を通す。
        requestExternalLink(viewer.src, {
          sourceWindow: viewWindow,
          open: (url) => {
            viewWindow.open(url, "_blank", "noopener,noreferrer");
          },
        });
      }
    }
  };

  const saveAllViewerImages = async () => {
    const images = viewer.saveImages;
    if (!images || images.length < 2 || isSavingAllImages) {
      return;
    }

    setIsSavingAllImages(true);
    let failed = 0;
    for (const url of images) {
      try {
        await saveMediaImage(url);
      } catch (error) {
        failed++;
        logger.error("画像の保存に失敗しました", { url, error });
      }
    }
    setIsSavingAllImages(false);
    if (failed > 0) {
      toast.error(`画像 ${images.length} 件のうち ${failed} 件を保存できませんでした`);
    } else {
      toast.success(`画像を ${images.length} 件保存しました`);
    }
  };

  const deleteViewerImage = async () => {
    const imageUrl = viewer.label;
    // Imgurからの削除は元に戻せないため、誤操作を防ぐために確認してから実行する。
    if (!viewWindow.confirm("この画像をImgurから削除します。元に戻せません。よろしいですか？")) {
      return;
    }

    try {
      await deleteImgurImage(imageUrl);
      closeViewerForScope();
      toast.success("画像を削除しました");
    } catch (error) {
      logger.error("画像の削除に失敗しました", { url: imageUrl, error });
      toast.error(error instanceof Error ? error.message : "画像を削除できませんでした");
    }
  };

  return {
    viewer,
    viewerStageRef,
    viewerCanvasRef,
    viewerImageRef,
    canNavigateViewerPrev: !!viewer.images && (viewer.currentIndex ?? 0) > 0,
    canNavigateViewerNext: !!viewer.images && (viewer.currentIndex ?? 0) < viewer.images.length - 1,
    isLoading,
    onOverlayClick: closeViewerForScope,
    onChromeClick: (event) => event.stopPropagation(),
    onNavigatePrev: () => navigateViewer(-1),
    onNavigateNext: () => navigateViewer(1),
    onZoomOut: () => {
      setZoomPivotToStageCenter();
      zoomOut();
    },
    onZoomReset: () => {
      setZoomPivotToStageCenter();
      resetScale();
    },
    onZoomIn: () => {
      setZoomPivotToStageCenter();
      zoomIn();
    },
    onSave: () => {
      void saveViewerImage();
    },
    onSaveAllImages: () => {
      void saveAllViewerImages();
    },
    isSavingAllImages,
    onCopy: () => {
      void copyPngImageWithNotice(
        async () => {
          const image = viewerImageRef.current;
          if (!image?.complete || image.naturalWidth === 0) {
            throw new Error("表示中の画像はまだ読み込まれていません");
          }
          return createViewerClipboardPng(image.currentSrc || viewer.src, viewSurface);
        },
        viewSurface,
        toast,
        "画像",
      );
    },
    canDeleteImage,
    onDeleteImage: () => {
      void deleteViewerImage();
    },
    onClose: closeViewerForScope,
    onImageLoad: () => {
      setImageLoading(false);
      measureViewerLayout();
    },
    onImageError: () => {
      // Rust側の取得にも失敗した場合はローディング表示を解除し、操作不能な状態を残さない。
      setImageLoading(false);
    },
  };
}
