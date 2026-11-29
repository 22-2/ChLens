/**
 * レス内の表示が切り替わって高さが変わったことを、祖先の仮想リストへ知らせるイベント。
 *
 * ResizeObserverの通知は描画の直前（requestAnimationFrameの後）に届くため、それを待つと
 * 伸びたレスと後続のレスが重なったフレームが生じる。表示を切り替えた部品がDOMへ反映した直後に
 * このイベントをバブリングさせ、仮想リストが同じタスクのうちに測り直せるようにする。
 */
export const CONTENT_RESIZE_EVENT = "chlens-content-resize";

/** 要素から祖先へ、高さが変わったことを知らせる。 */
export function dispatchContentResize(element: Element): void {
  element.dispatchEvent(new Event(CONTENT_RESIZE_EVENT, { bubbles: true }));
}
