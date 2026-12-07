import type React from "react";
import type { RefObject } from "react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useViewSurface } from "src/view/browser/hooks/use-view-surface";
import { POPUP_SELECTOR } from "src/view/browser/utils/constants";
import { getEventTargetElement } from "src/view/browser/utils/dom";
import {
  getPopupElementId,
  isContextMenuPopupId,
  isPopupBranchTarget as isPopupBranchTargetElement,
  POPUP_KEEP_OPEN_TARGET_SELECTOR,
} from "src/view/browser/utils/popup-dom";

const POPUP_MOUSELEAVE_SUPPRESS_MS = 250;
const TOUCH_TAP_MAX_MOVEMENT = 12;
const TOUCH_MOUSE_SUPPRESS_MS = 800;
/** 別Portalで描画され、親popupの外側として扱わない操作面。 */
const OUTSIDE_IGNORED_SURFACE_SELECTOR = ".mobile-menu, .mobile-menu__backdrop, .media-viewer";

/**
 * popup要素のhover・outside click・子popup遷移をまとめて扱うhook。
 *
 * リンクや中クリック直後のmouseleave抑止も同じイベント順序に依存するため、
 * 別hookへ分けず、このhook内でclose判定と一体に管理する。
 */
export interface PopupCloseBehaviorParams {
  popupRef?: RefObject<HTMLElement | null>;
  outsideClickIgnoreRefs?: Array<RefObject<HTMLElement | null>>;
  popupId?: string;
  isPopupDescendantOf?: (popupId: string, ancestorId: string) => boolean;
  onEnterFromDescendant?: () => void;
  closeDisabled?: boolean;
  closeOnMouseLeave?: boolean;
  closeOnOutsideClick?: boolean;
  onClose: () => void;
  onPopupMouseDown?: () => void;
  onPopupMouseEnter?: () => void;
  onPopupMouseLeave?: () => void;
}

export interface PopupCloseBehaviorResult {
  armMouseLeaveCloseSuppression: () => void;
  handleAuxClickCapture: (event: React.MouseEvent<HTMLElement>) => void;
  handleMouseDownCapture: (event: React.MouseEvent<HTMLElement>) => void;
  handleMouseEnter: (event: React.MouseEvent<HTMLElement>) => void;
  handleMouseLeave: (event: React.MouseEvent<HTMLElement>) => void;
}

export function usePopupCloseBehavior({
  popupRef,
  outsideClickIgnoreRefs,
  popupId,
  isPopupDescendantOf,
  onEnterFromDescendant,
  closeDisabled,
  closeOnMouseLeave = true,
  closeOnOutsideClick = true,
  onClose,
  onPopupMouseDown,
  onPopupMouseEnter,
  onPopupMouseLeave,
}: PopupCloseBehaviorParams): PopupCloseBehaviorResult {
  const { window: viewWindow, document: viewDocument } = useViewSurface();
  const [isHovering, setIsHovering] = useState(false);
  const onCloseRef = useRef(onClose);
  useLayoutEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);
  const suppressNextDisableReleaseCloseRef = useRef(false);

  const suppressCloseUntilRef = useRef(0);
  const suppressNextMouseLeaveRef = useRef(false);

  const armMouseLeaveCloseSuppression = useCallback(() => {
    // middle click 後の close はブラウザやデバイス差で発火タイミングが揺れるため、
    // 時間窓だけでなく「次の mouseleave を1回だけ必ず無視」するガードを併用する。
    suppressNextMouseLeaveRef.current = true;
    suppressCloseUntilRef.current = Date.now() + POPUP_MOUSELEAVE_SUPPRESS_MS;
  }, []);

  const handleMouseDownCapture = useCallback(
    (event: React.MouseEvent<HTMLElement>) => {
      const target = getEventTargetElement(event.target, viewWindow);
      if (target?.closest(POPUP_KEEP_OPEN_TARGET_SELECTOR)) {
        // popup本体クリック時は枝を畳みたいが、リンク操作まで同じ扱いにすると
        // 「ポップアップ内のa要素を押した瞬間に子popupが消える」ので先に除外する。
        armMouseLeaveCloseSuppression();
        return;
      }

      // 右クリック（button=2）は contextmenu イベントで処理するため、
      // onPopupMouseDown を呼ばない。呼ぶと Zustand 状態更新が
      // contextmenu より先に同期レンダリングされ、テキスト選択が消えてしまう。
      if (event.button === 2) {
        return;
      }

      onPopupMouseDown?.();
    },
    [armMouseLeaveCloseSuppression, onPopupMouseDown, viewWindow],
  );

  const shouldSuppressMouseLeaveClose = useCallback(() => {
    if (suppressNextMouseLeaveRef.current) {
      suppressNextMouseLeaveRef.current = false;
      return true;
    }
    return suppressCloseUntilRef.current > Date.now();
  }, []);

  const handleAuxClickCapture = useCallback(
    (event: React.MouseEvent<HTMLElement>) => {
      if (event.button !== 1) {
        return;
      }

      const target = getEventTargetElement(event.target, viewWindow);
      if (!target?.closest(POPUP_KEEP_OPEN_TARGET_SELECTOR)) {
        return;
      }

      armMouseLeaveCloseSuppression();
    },
    [armMouseLeaveCloseSuppression, viewWindow],
  );

  const isPopupBranchTarget = useCallback(
    (target: EventTarget | null) =>
      isPopupBranchTargetElement(target, popupId, isPopupDescendantOf, viewWindow),
    [isPopupDescendantOf, popupId, viewWindow],
  );

  const isWithinIgnoredOutsideTarget = useCallback(
    (target: EventTarget | null) => {
      const targetElement = getEventTargetElement(target, viewWindow);
      if (!targetElement) {
        return false;
      }

      return (
        outsideClickIgnoreRefs?.some((ignoreRef) => ignoreRef.current?.contains(targetElement)) ??
        false
      );
    },
    [outsideClickIgnoreRefs, viewWindow],
  );

  const prevCloseDisabledRef = useRef(!!closeDisabled);
  useEffect(() => {
    const wasDisabled = prevCloseDisabledRef.current;
    prevCloseDisabledRef.current = !!closeDisabled;
    const isActuallyHovering = popupRef?.current?.matches(":hover") ?? isHovering;
    if (!closeOnMouseLeave) {
      // コンテキストメニューは outside click でのみ閉じる仕様なので、
      // 子popup終了時の disable 復帰で親まで自動 close しない。
      return;
    }
    if (wasDisabled && !closeDisabled && suppressNextDisableReleaseCloseRef.current) {
      // 子から親へ戻る途中は child branch を先に落とすので、
      // disable 復帰の瞬間だけ親の自動 close を1回抑止して hover 遷移を待つ。
      suppressNextDisableReleaseCloseRef.current = false;
      return;
    }
    // 子popupが閉じた直後に mouseleave を取り逃したケースは、
    // React state だけだと子popup経由の移動で stale になることがあるため、
    // 復帰判定だけは実 DOM の :hover を優先して閉じ忘れを防ぐ。
    if (wasDisabled && !closeDisabled && !isActuallyHovering) {
      onCloseRef.current();
    }
  }, [closeDisabled, closeOnMouseLeave, isHovering, popupRef]);

  useEffect(() => {
    let touch: { id: number; x: number; y: number; moved: boolean } | null = null;
    let suppressMouseUntil = 0;
    let swallowClickUntil = 0;
    /** popupを閉じたときだけtrueを返す。 */
    const handleOutsideTarget = (eventTarget: EventTarget | null): boolean => {
      const targetPopupId = getPopupElementId(eventTarget, viewWindow);
      if (
        popupId &&
        targetPopupId &&
        targetPopupId !== popupId &&
        isPopupBranchTarget(eventTarget)
      ) {
        // 子メニュー内 click で child branch が閉じた直後は、
        // 親 popup まで disable 復帰 auto-close で巻き込まないように1回だけ抑止する。
        suppressNextDisableReleaseCloseRef.current = true;
      }

      // トリガー上の pointer/mouse down では先に close せず、
      // 後段の click トグルに開閉の責務を寄せて「閉じるつもりが再オープン」を防ぐ。
      if (isWithinIgnoredOutsideTarget(eventTarget)) {
        return false;
      }

      if (!closeOnOutsideClick) {
        return false;
      }

      const target = getEventTargetElement(eventTarget, viewWindow);
      // Androidのメニューやメディアビューアは別のPortalに描画されるため、親popupの外側として扱わない。
      if (target?.closest(OUTSIDE_IGNORED_SURFACE_SELECTOR)) return false;
      if (target && popupRef?.current?.contains(target)) {
        return false;
      }

      const popupElement = target?.closest(POPUP_SELECTOR);
      if (!popupElement) {
        onCloseRef.current();
        return true;
      }

      if (!popupId) {
        return false;
      }

      if (isPopupBranchTarget(eventTarget)) {
        return false;
      }

      onCloseRef.current();
      return true;
    };
    const handleOutsideMouseDown = (event: MouseEvent) => {
      if (Date.now() < suppressMouseUntil) return;
      handleOutsideTarget(event.target);
    };
    const handleTouchStart = (event: TouchEvent) => {
      if (event.touches.length !== 1) {
        touch = null;
        return;
      }
      const point = event.touches[0];
      touch = { id: point.identifier, x: point.clientX, y: point.clientY, moved: false };
    };
    const handleTouchMove = (event: TouchEvent) => {
      if (!touch) return;
      const point = Array.from(event.touches).find((item) => item.identifier === touch?.id);
      if (!point || event.touches.length !== 1) {
        touch = null;
        return;
      }
      if (Math.hypot(point.clientX - touch.x, point.clientY - touch.y) > TOUCH_TAP_MAX_MOVEMENT) {
        touch.moved = true;
      }
    };
    const handleTouchEnd = (event: TouchEvent) => {
      const current = touch;
      touch = null;
      if (!current || current.moved || event.touches.length !== 0) return;
      const point = Array.from(event.changedTouches).find((item) => item.identifier === current.id);
      if (
        !point ||
        Math.hypot(point.clientX - current.x, point.clientY - current.y) > TOUCH_TAP_MAX_MOVEMENT
      )
        return;
      // タップ後に生成される互換mousedownで同じpopupを二重に閉じない。
      suppressMouseUntil = Date.now() + TOUCH_MOUSE_SUPPRESS_MS;
      if (handleOutsideTarget(event.target)) {
        // 閉じるためのタップが背後のレスにも届くと、返信ツリーなどが続けて開いてしまう。
        // 合成clickを止め、念のため直後のclickも捕捉して破棄する。
        swallowClickUntil = Date.now() + TOUCH_MOUSE_SUPPRESS_MS;
        if (event.cancelable) event.preventDefault();
      }
    };
    const handleClickCapture = (event: MouseEvent) => {
      if (Date.now() >= swallowClickUntil) return;
      event.preventDefault();
      event.stopPropagation();
    };
    const handleTouchCancel = () => {
      touch = null;
    };
    viewDocument.addEventListener("mousedown", handleOutsideMouseDown);
    viewDocument.addEventListener("touchstart", handleTouchStart, true);
    viewDocument.addEventListener("touchmove", handleTouchMove, true);
    viewDocument.addEventListener("touchend", handleTouchEnd, true);
    viewDocument.addEventListener("touchcancel", handleTouchCancel, true);
    viewDocument.addEventListener("click", handleClickCapture, true);
    return () => {
      viewDocument.removeEventListener("mousedown", handleOutsideMouseDown);
      viewDocument.removeEventListener("touchstart", handleTouchStart, true);
      viewDocument.removeEventListener("touchmove", handleTouchMove, true);
      viewDocument.removeEventListener("touchend", handleTouchEnd, true);
      viewDocument.removeEventListener("touchcancel", handleTouchCancel, true);
      viewDocument.removeEventListener("click", handleClickCapture, true);
    };
  }, [
    closeOnOutsideClick,
    isPopupBranchTarget,
    isWithinIgnoredOutsideTarget,
    popupId,
    popupRef,
    viewDocument,
    viewWindow,
  ]);

  const handleMouseEnter = (event: React.MouseEvent<HTMLElement>) => {
    setIsHovering(true);
    const relatedPopupId = getPopupElementId(event.relatedTarget, viewWindow);
    if (popupId && isPopupDescendantOf?.(relatedPopupId ?? "", popupId)) {
      if (isContextMenuPopupId(relatedPopupId)) {
        // コンテキストメニューは outside click まで維持したいので、
        // 子メニューから親へ戻っても branch を自動で閉じない。
        onPopupMouseEnter?.();
        return;
      }
      // 親へ戻った瞬間にその親配下の枝を畳むと、子から親へ戻った後に古い子孫が残らない。
      suppressNextDisableReleaseCloseRef.current = true;
      onEnterFromDescendant?.();
    }
    onPopupMouseEnter?.();
  };

  const handleMouseLeave = (event: React.MouseEvent<HTMLElement>) => {
    const relatedTarget = getEventTargetElement(event.relatedTarget, viewWindow);
    if (relatedTarget && event.currentTarget.contains(relatedTarget)) {
      return;
    }
    const relatedPopupId = getPopupElementId(event.relatedTarget, viewWindow);
    if (popupId && relatedPopupId) {
      if (isPopupBranchTarget(event.relatedTarget)) {
        // 子孫popupへ移動した時も実際には親popupを離れているので hover だけは解除し、
        // 子が閉じた瞬間に「まだ親を指しているか」を closeDisabled の復帰判定で見直せるようにする。
        setIsHovering(false);
        return;
      }
    }
    if (
      !popupId &&
      getEventTargetElement(event.relatedTarget, viewWindow)?.closest(POPUP_SELECTOR)
    ) {
      return;
    }
    if (shouldSuppressMouseLeaveClose()) {
      return;
    }
    // 子孫へ抜ける時だけ枝を維持し、それ以外の遷移は種類に関係なく現在のpopupを閉じる。
    onPopupMouseLeave?.();
    setIsHovering(false);
    if (!closeOnMouseLeave) {
      return;
    }
    if (closeDisabled) {
      return;
    }
    onCloseRef.current();
  };

  return {
    armMouseLeaveCloseSuppression,
    handleAuxClickCapture,
    handleMouseDownCapture,
    handleMouseEnter,
    handleMouseLeave,
  };
}
