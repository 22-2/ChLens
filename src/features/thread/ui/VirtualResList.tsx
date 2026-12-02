import type { ReactVirtualizer } from "@tanstack/react-virtual";
import { type ReactNode, useCallback, useLayoutEffect, useRef } from "react";
import type { VirtualKey } from "src/features/thread/browser/use-thread-virtual-list";
import { CONTENT_RESIZE_EVENT } from "src/view/browser/utils/content-resize-event";

interface VirtualResListProps {
  virtualizer: ReactVirtualizer<HTMLElement, HTMLElement>;
  keys: readonly VirtualKey[];
  renderItem: (key: VirtualKey) => ReactNode;
  /** ジャンプ先として強調するレス。描画された時点で一度だけ強調する。 */
  highlightKey: VirtualKey | null;
  onHighlightApplied: (key: VirtualKey) => void;
}

const HIGHLIGHT_CLASS = "res--highlighted";

/**
 * 表示範囲にかかるレスだけを描画するレス一覧。
 *
 * 全体の高さを持つ箱の中に、TanStack Virtualが選んだレスを絶対配置する。
 * 位置はTanStack Virtualの計測値で決まるため、範囲外のレスを外しても
 * 見えているレスの位置は動かない。
 */
export function VirtualResList({
  virtualizer,
  keys,
  renderItem,
  highlightKey,
  onHighlightApplied,
}: VirtualResListProps) {
  const listRef = useRef<HTMLDivElement>(null);
  const virtualItems = virtualizer.getVirtualItems();
  const setListRef = useCallback(
    (node: HTMLDivElement | null) => {
      listRef.current = node;
      virtualizer.containerRef(node);
    },
    [virtualizer],
  );

  // レス内の部品が表示を切り替えた直後に測り直し、伸びた分を描画前に後続レスへ反映する。
  // ResizeObserverの通知を待つと、伸びたレスと後続のレスが重なったフレームが生じる。
  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const handleContentResize = (event: Event) => {
      const item = (event.target as HTMLElement).closest<HTMLElement>(".virtual-res-list__item");
      if (!item) return;
      virtualizer.resizeItem(virtualizer.indexFromElement(item), item.offsetHeight);
    };
    list.addEventListener(CONTENT_RESIZE_EVENT, handleContentResize);
    return () => list.removeEventListener(CONTENT_RESIZE_EVENT, handleContentResize);
  }, [virtualizer]);

  useLayoutEffect(() => {
    if (highlightKey === null) return;
    const item = listRef.current?.querySelector(`[data-virtual-key="${String(highlightKey)}"]`);
    // 飛び先がまだ描画範囲に入っていなければ、次の描画で再び試す。
    const target = item?.querySelector<HTMLElement>("[data-res-num]");
    if (!target) return;
    target.classList.add(HIGHLIGHT_CLASS);
    target.addEventListener("animationend", () => target.classList.remove(HIGHLIGHT_CLASS), {
      once: true,
    });
    onHighlightApplied(highlightKey);
  }, [highlightKey, onHighlightApplied, virtualItems]);

  return (
    <div
      ref={setListRef}
      className="virtual-res-list"
      onLoadCapture={(event) => {
        // 別窓の要素は異なるWindowに属するため、instanceofで判定しない。
        const target = event.target as HTMLElement;
        if (target.tagName !== "IMG") return;
        const item = target.closest<HTMLElement>(".virtual-res-list__item");
        if (!item) return;
        // キャッシュ済み画像の復元はResizeObserverより先に描画されるため、その場で高さを反映する。
        virtualizer.resizeItem(virtualizer.indexFromElement(item), item.offsetHeight);
      }}
    >
      {virtualItems.map((item) => (
        <div
          key={String(item.key)}
          data-virtual-key={String(item.key)}
          data-index={item.index}
          ref={virtualizer.measureElement}
          className="virtual-res-list__item"
        >
          {renderItem(keys[item.index]!)}
        </div>
      ))}
    </div>
  );
}
