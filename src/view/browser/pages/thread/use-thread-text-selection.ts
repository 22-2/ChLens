import { type RefObject, useEffect, useState } from "react";
import { useViewSurface } from "src/view/browser/hooks/use-view-surface";
import { getEventTargetElement } from "src/view/browser/utils/dom";

/** ポップアップの描画先（PopupPortalLayer）の中のノードか。 */
function isInsidePopupLayer(node: Node | null, viewWindow: Window): boolean {
  const element = getEventTargetElement(node, viewWindow);
  return element?.closest("[data-popup-portal-layer]") != null;
}

/**
 * 選択範囲の端がスレ本文の中にあり、文字を選んでいるか。
 *
 * 変更理由: ポップアップの描画先はスレ本文と同じルートの中にあるため、ルートに含まれるかだけでは
 * ポップアップ内の選択でも自動更新が止まる。ポップアップは新着の描画で動かないので対象から外す。
 * ポップアップから外へはみ出したドラッグでも止まらないよう、選択を始めた側（anchor）で見分ける。
 */
function hasTextSelectionInside(root: HTMLElement | null, viewWindow: Window): boolean {
  const selection = viewWindow.getSelection();
  if (root == null || selection == null || selection.isCollapsed) return false;
  const { anchorNode, focusNode } = selection;
  if (isInsidePopupLayer(anchorNode, viewWindow)) return false;
  return (
    (anchorNode != null && root.contains(anchorNode)) ||
    (focusNode != null && root.contains(focusNode))
  );
}

/**
 * スレ本文で文字を選んでいる間 true を返す。
 *
 * 変更理由: 長押しやドラッグで文字を選んでいる最中に自動更新で新着が描画されると、
 * 本文が動いて選択範囲が崩れ、コピーやNG登録の操作ができなくなる。
 * 選択の有無は selectionchange で追い、選択を解いたら自動更新を再開できるようにする。
 */
export function useThreadTextSelection(rootRef: RefObject<HTMLElement | null>): boolean {
  const { window: viewWindow, document: viewDocument } = useViewSurface();
  const [isSelecting, setIsSelecting] = useState(false);

  useEffect(() => {
    const update = () => {
      setIsSelecting(hasTextSelectionInside(rootRef.current, viewWindow));
    };
    update();
    viewDocument.addEventListener("selectionchange", update);
    return () => viewDocument.removeEventListener("selectionchange", update);
  }, [rootRef, viewDocument, viewWindow]);

  return isSelecting;
}
