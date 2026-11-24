import type { MouseEvent } from "react";
import { isTauriAndroidBuild } from "src/app/platform/runtime";
import { parseAnchors } from "src/view/browser/utils/anchor";
import { getEventTargetElement } from "src/view/browser/utils/dom";

/** アンカーを含むレス本体だけを対象とし、リンク操作やテキスト選択を優先する。 */
export function shouldOpenReplyTreeOnTap(event: MouseEvent, message: string): boolean {
  if (
    !isTauriAndroidBuild() ||
    parseAnchors(message).length === 0 ||
    event.button !== 0 ||
    event.defaultPrevented
  ) {
    return false;
  }
  const viewWindow = event.currentTarget.ownerDocument.defaultView ?? window;
  const target = getEventTargetElement(event.target, viewWindow);
  if (
    !target ||
    target.closest(
      "a, button, input, select, textarea, [contenteditable], .res__id, .res__rep, .res__thumb, .res__media-embed",
    )
  ) {
    return false;
  }
  return viewWindow.getSelection()?.isCollapsed !== false;
}
