import { type RefObject, useLayoutEffect } from "react";
import { isHTMLElementInWindow } from "src/view/browser/utils/dom";

export interface PopupViewportBounds {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

export function getPopupViewportBounds(
  targetWindow: Window = globalThis.window,
  targetDocument: Document = targetWindow.document,
): PopupViewportBounds {
  const statusBar = targetDocument.querySelector(".status-bar");
  const viewport = targetWindow.visualViewport;
  let bottom = viewport ? viewport.offsetTop + viewport.height : targetWindow.innerHeight;

  if (isHTMLElementInWindow(statusBar, targetWindow)) {
    const statusBarRect = statusBar.getBoundingClientRect();
    if (statusBarRect.height > 0 && statusBarRect.top >= 0 && statusBarRect.top < bottom) {
      bottom = statusBarRect.top;
    }
  }

  // Androidのナビゲーションは画面下にあるため、その上端までに収める。
  const mobileBar = targetDocument.querySelector(
    '.browser-shell[data-android="true"] .nav-bar--mobile',
  );
  if (isHTMLElementInWindow(mobileBar, targetWindow)) {
    const rect = mobileBar.getBoundingClientRect();
    if (rect.height > 0 && rect.top >= 0 && rect.top < bottom) bottom = rect.top;
  }

  return {
    left: 0,
    top: 0,
    right: targetWindow.innerWidth,
    bottom,
    width: targetWindow.innerWidth,
    height: Math.max(0, bottom),
  };
}

/** Androidのポップアップが画面を占拠しないよう、表示領域に対する高さの上限比率を決める。 */
const ANDROID_POPUP_MAX_HEIGHT_RATIO = 0.5;

/**
 * ポップアップ要素がビューポートからはみ出さないよう位置を補正する。
 *
 * position:absolute の場合は offsetParent の座標系（getBoundingClientRect）を使って
 * style.left / style.top を補正するため、スクロールコンテナ内に配置されていても正しく動作する。
 */
function adjustPopupOverflow(
  el: HTMLElement,
  margin: number,
  targetWindow: Window,
  targetDocument: Document,
  aboveY?: number,
): void {
  let rect = el.getBoundingClientRect();
  // 変更理由: 非表示タブ（display:none）の中では寸法も座標も0になり、左上にはみ出していると誤判定して
  // 位置を margin へ書き換えていた。表示された時のResizeObserverで正しい寸法を測り直せば足りるので、
  // 寸法が無い間は補正せず、保存されている位置をそのまま残す。
  if (rect.width === 0 && rect.height === 0) {
    return;
  }
  const viewport = getPopupViewportBounds(targetWindow, targetDocument);
  if (targetDocument.querySelector('.browser-shell[data-android="true"]')) {
    // 高いポップアップは位置だけでは収まらないため、本文を内側でスクロールできる高さに制限する。
    // 画面の大半を覆うと背後のスレが見えなくなるので、表示領域の半分程度までに抑える。
    const fitHeight = Math.max(0, viewport.height - margin * 2);
    el.style.maxHeight = `${Math.min(fitHeight, viewport.height * ANDROID_POPUP_MAX_HEIGHT_RATIO)}px`;
    rect = el.getBoundingClientRect();
  }
  // offsetParent の viewport 上の位置を取得し、absolute 座標系での補正量を計算する。
  // offsetParent が null (body 直下など) の場合は {left:0, top:0} とみなす。
  const cb = el.offsetParent?.getBoundingClientRect() ?? { left: 0, top: 0 };
  let nextLeft: number | null = null;
  let nextTop: number | null = null;

  if (rect.right > viewport.right - margin) {
    nextLeft = viewport.right - rect.width - margin - cb.left;
  }
  if (rect.bottom > viewport.bottom - margin) {
    // 操作位置を覆わず上側に収まるときは反転し、無理なら表示領域内へ寄せる。
    const flippedTop = aboveY == null ? undefined : aboveY - rect.height;
    nextTop =
      flippedTop != null && flippedTop >= viewport.top + margin
        ? flippedTop - cb.top
        : Math.max(viewport.top + margin, viewport.bottom - rect.height - margin) - cb.top;
  }
  if (rect.left < viewport.left + margin) {
    nextLeft = viewport.left + margin - cb.left;
  }
  if (rect.top < viewport.top + margin) {
    nextTop = viewport.top + margin - cb.top;
  }

  // ResizeObserver の通知内で同じ値を書き戻すと、レイアウト再計算を連鎖させる。
  // 値が実際に変わる時だけ更新して、補正自身による無限通知を防ぐ。
  if (nextLeft != null) {
    const left = `${nextLeft}px`;
    if (el.style.left !== left) {
      el.style.left = left;
    }
  }
  if (nextTop != null) {
    const top = `${nextTop}px`;
    if (el.style.top !== top) {
      el.style.top = top;
    }
  }
}

/**
 * ポップアップの初期表示後も、寸法やビューポートの変化に追従して位置を補正するフック。
 *
 * 返信ツリーの追加レスや画像の読み込みで高さが変わるポップアップは、マウント時だけの
 * 補正では画面下端・ステータスバー領域へはみ出すため、全ポップアップで変化を監視する。
 */
export function useAdjustOverflow(
  ref: RefObject<HTMLElement | null>,
  margin = 8,
  aboveY?: number,
  enabled = true,
): void {
  // 変更理由: useEffectは描画後に遅れて走るため、はみ出した位置が一瞬見えてから補正されてガクッと動いていた。
  // useLayoutEffectで描画直後の初回補正を画面に出る前に終わらせる。
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !enabled) return;

    const targetDocument = el.ownerDocument;
    const targetWindow = targetDocument.defaultView ?? globalThis.window;
    const adjust = () => adjustPopupOverflow(el, margin, targetWindow, targetDocument, aboveY);
    adjust();

    targetWindow.addEventListener("resize", adjust);
    targetWindow.visualViewport?.addEventListener("resize", adjust);
    targetWindow.visualViewport?.addEventListener("scroll", adjust);

    const ResizeObserverConstructor = targetWindow.ResizeObserver;
    const resizeObserver =
      typeof ResizeObserverConstructor === "undefined"
        ? null
        : new ResizeObserverConstructor(() => {
            adjust();
          });
    resizeObserver?.observe(el);

    return () => {
      targetWindow.removeEventListener("resize", adjust);
      targetWindow.visualViewport?.removeEventListener("resize", adjust);
      targetWindow.visualViewport?.removeEventListener("scroll", adjust);
      resizeObserver?.disconnect();
    };
  }, [aboveY, enabled, margin, ref]);
}
