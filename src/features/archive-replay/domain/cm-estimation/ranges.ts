import type { CmTimeRange } from "./coverage";

/**
 * 区間の和集合の長さ。重なる区間は一度だけ数え、within を渡すとその範囲に切り詰めて数える。
 * 選択・検算・評価・経過時間で同じ数え方をしないと、画面の検算と内部の判断が食い違うため共通化する。
 */
export function unionLength(ranges: readonly CmTimeRange[], within?: CmTimeRange): number {
  const sorted = ranges
    .map((range) => ({
      startSeconds: within ? Math.max(range.startSeconds, within.startSeconds) : range.startSeconds,
      endSeconds: within ? Math.min(range.endSeconds, within.endSeconds) : range.endSeconds,
    }))
    .filter((range) => range.endSeconds > range.startSeconds)
    .sort((a, b) => a.startSeconds - b.startSeconds);
  let end = Number.NEGATIVE_INFINITY;
  let total = 0;
  for (const range of sorted) {
    total += Math.max(0, range.endSeconds - Math.max(end, range.startSeconds));
    end = Math.max(end, range.endSeconds);
  }
  return total;
}
