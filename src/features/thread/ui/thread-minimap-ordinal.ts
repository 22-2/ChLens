import type { ThreadResponseLayout } from "src/features/thread/browser/use-thread-virtual-list";

/*
 * ミニマップの縦位置は、ピクセルではなく「何番目のレスか」（レス順位）を基準にする。
 * 描画・ドラッグ・クリックが同じ変換を使うよう、順位とリスト内位置の変換をここへまとめる。
 */

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export interface MinimapResponseEntry {
  resNum: number;
  top: number;
  size: number;
  /** 表示中のレスの中での順位。高さの実測値が変わっても動かない。 */
  ordinal: number;
}

export function collectResponses(layout: ThreadResponseLayout): MinimapResponseEntry[] {
  const entries: MinimapResponseEntry[] = [];
  layout.forEachResponse((resNum, top, size) => {
    if (size === 0) return;
    entries.push({ resNum, top, size, ordinal: entries.length });
  });
  return entries;
}

/**
 * リスト内のピクセル位置を「何番目のレスか」の割合へ変換する。
 *
 * 仮想スクロールでは未実測レスの高さが推定値から実測値へ置き換わり、全体の高さと
 * 各レスの位置がスクロール中も変わる。ピクセル位置をそのままミニマップへ写すと
 * マーカーが動いて見えるため、位置はレス順位を基準にし、レス内の割合だけ高さを使う。
 */
export function listYToOrdinal(entries: readonly MinimapResponseEntry[], listY: number): number {
  if (entries.length === 0) {
    return 0;
  }

  const first = entries[0]!;
  const last = entries[entries.length - 1]!;
  if (listY <= first.top) {
    return 0;
  }
  if (listY >= last.top + last.size) {
    return entries.length;
  }

  let low = 0;
  let high = entries.length - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (entries[middle]!.top <= listY) low = middle;
    else high = middle - 1;
  }

  const entry = entries[low]!;
  const fraction = entry.size > 0 ? clamp((listY - entry.top) / entry.size, 0, 1) : 0;
  return entry.ordinal + fraction;
}

/** 既読線の位置を、ミニマップのレス順位（その位置より前にあるレスの数）へ変換する。 */
export function getReadPositionOrdinal(
  entries: readonly MinimapResponseEntry[],
  firstUnreadResNum: number | null,
): number {
  if (firstUnreadResNum == null) {
    return entries.length;
  }
  // 本文の境界（getReadBoundaryIndex）と同じく、未読の先頭以降で最初に表示されるレスの手前に引く。
  const index = entries.findIndex((entry) => entry.resNum >= firstUnreadResNum);
  return index >= 0 ? index : entries.length;
}

/** レス順位をリスト内のピクセル位置へ戻す。ミニマップのクリック位置から移動先を決める。 */
export function ordinalToListY(entries: readonly MinimapResponseEntry[], ordinal: number): number {
  if (entries.length === 0) {
    return 0;
  }
  if (ordinal <= 0) {
    return entries[0]!.top;
  }
  if (ordinal >= entries.length) {
    const last = entries[entries.length - 1]!;
    return last.top + last.size;
  }

  const index = Math.floor(ordinal);
  const entry = entries[index]!;
  return entry.top + entry.size * (ordinal - index);
}
