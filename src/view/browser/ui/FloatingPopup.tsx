import type { CSSProperties, MouseEventHandler, ReactNode } from "react";
import React, { useEffect, useRef } from "react";
import { isTauriAndroidBuild } from "src/app/platform/runtime";
import { useConfigBooleanSetting } from "src/view/browser/hooks/use-config-boolean-setting";
import { usePopupCloseBehavior } from "src/view/browser/hooks/use-popup-close-behavior";
import { POPUP_CLOSE_OUTSIDE_ONLY_CONFIG_KEY } from "src/view/browser/utils/popup-settings";
import { useAdjustOverflow } from "src/view/browser/utils/use-adjust-overflow";

export interface FloatingPopupRenderProps {
  /** 子要素のリンク操作で mouseleave close を一時的に抑止する。 */
  armMouseLeaveCloseSuppression: () => void;
}

export interface FloatingPopupProps {
  className: string;
  x: number;
  y: number;
  aboveY?: number;
  zIndex?: CSSProperties["zIndex"];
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
  onMouseOver?: MouseEventHandler<HTMLDivElement>;
  children: ReactNode | ((props: FloatingPopupRenderProps) => ReactNode);
}

/**
 * Thread popupで共有する座標付きの表示要素。
 *
 * popupの親子関係や閉じ方はfeature側へ漏らさず、DOM属性・座標補正・
 * mouse lifecycleをここへ集約する。内容の描画だけはrender propで各featureが担当する。
 */
export const FloatingPopup: React.FC<FloatingPopupProps> = ({
  className,
  x,
  y,
  aboveY,
  zIndex,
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
  onMouseOver,
  children,
}) => {
  const popupRef = useRef<HTMLDivElement>(null);
  const { value: closeOnlyOnOutsideClick } = useConfigBooleanSetting(
    POPUP_CLOSE_OUTSIDE_ONLY_CONFIG_KEY,
  );
  const {
    armMouseLeaveCloseSuppression,
    handleAuxClickCapture,
    handleMouseDownCapture,
    handleMouseEnter,
    handleMouseLeave,
  } = usePopupCloseBehavior({
    popupRef,
    popupId,
    isPopupDescendantOf,
    onEnterFromDescendant,
    closeDisabled,
    closeOnMouseLeave: closeOnMouseLeave && !closeOnlyOnOutsideClick,
    closeOnOutsideClick,
    onClose,
    onPopupMouseDown,
    onPopupMouseEnter,
    onPopupMouseLeave,
  });

  useEffect(() => {
    if (!isTauriAndroidBuild()) return;
    const element = popupRef.current;
    if (!element) return;
    const owner = element.ownerDocument;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      // 他のタブの非表示popupを除き、最前面の1つだけを閉じる。
      const visiblePopups = [...owner.querySelectorAll<HTMLElement>('[data-popup="true"]')].filter(
        (popup) => popup.getClientRects().length > 0,
      );
      const top = visiblePopups.reduce<HTMLElement | null>((highest, popup) => {
        if (!highest) return popup;
        return (Number.parseInt(getComputedStyle(popup).zIndex, 10) || 0) >=
          (Number.parseInt(getComputedStyle(highest).zIndex, 10) || 0)
          ? popup
          : highest;
      }, null);
      if (top !== element) return;
      event.preventDefault();
      onClose();
    };
    owner.addEventListener("keydown", onKeyDown);
    return () => owner.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  // position:absolute のpopupをviewport内へ収める補正は全popupで共通化する。
  useAdjustOverflow(popupRef, 8, aboveY);

  const content =
    typeof children === "function" ? children({ armMouseLeaveCloseSuppression }) : children;

  return (
    <div
      ref={popupRef}
      data-popup="true"
      data-popup-id={popupId}
      className={className}
      style={{ left: x, top: y, ...(zIndex != null && { zIndex }) }}
      onMouseDownCapture={handleMouseDownCapture}
      onAuxClickCapture={handleAuxClickCapture}
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
      onMouseOver={onMouseOver}
    >
      {content}
    </div>
  );
};

FloatingPopup.displayName = "FloatingPopup";
