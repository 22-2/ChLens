import type { MouseEvent } from "react";
import { isTauriAndroidBuild } from "src/app/platform/runtime";
import { getEventTargetElement } from "src/view/browser/utils/dom";

/** リンクなどの個別操作やテキスト選択を優先し、Androidのレス本体だけで返信を開く。 */
export function shouldOpenRepliesOnTap(event: MouseEvent, replyCount: number): boolean {
  if (!isTauriAndroidBuild() || replyCount === 0 || event.button !== 0 || event.defaultPrevented) {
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
