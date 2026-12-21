/** 画像の前後移動とみなす縦方向の移動量（px）。 */
export const SWIPE_NAVIGATE_DISTANCE = 64;
/** 斜めの動きを縦スワイプと誤認しないよう、縦の移動量が横の何倍以上かを決める。 */
const SWIPE_VERTICAL_RATIO = 1.5;
/** 倍率がこの値以下なら、拡大していない状態として扱う。 */
const ZOOMED_SCALE_THRESHOLD = 1.01;

export function isViewerZoomed(scale: number): boolean {
  return scale > ZOOMED_SCALE_THRESHOLD;
}

/** 上へのスワイプは次の画像（+1）、下へのスワイプは前の画像（-1）。条件を満たさなければ0。 */
export function getSwipeNavigationDelta(dx: number, dy: number): -1 | 0 | 1 {
  if (
    Math.abs(dy) < SWIPE_NAVIGATE_DISTANCE ||
    Math.abs(dy) < Math.abs(dx) * SWIPE_VERTICAL_RATIO
  ) {
    return 0;
  }
  return dy < 0 ? 1 : -1;
}

/** 2本指の間隔の変化率を、開始時の倍率へ掛けて新しい倍率にする。 */
export function getPinchScale(startScale: number, startDistance: number, distance: number): number {
  if (startDistance <= 0) return startScale;
  return startScale * (distance / startDistance);
}
