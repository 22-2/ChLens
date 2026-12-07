import { describe, expect, it } from "vite-plus/test";

import { getPinchScale, getSwipeNavigationDelta, isViewerZoomed } from "./media-viewer-touch";

describe("メディアビューアのタッチ判定", () => {
  it("上へのスワイプで次、下へのスワイプで前の画像へ移る", () => {
    expect(getSwipeNavigationDelta(0, -80)).toBe(1);
    expect(getSwipeNavigationDelta(0, 80)).toBe(-1);
  });

  it("移動量が足りないスワイプや、横に傾いたスワイプでは移動しない", () => {
    expect(getSwipeNavigationDelta(0, -30)).toBe(0);
    expect(getSwipeNavigationDelta(100, -100)).toBe(0);
  });

  it("2本指の間隔の変化率で倍率を決める", () => {
    expect(getPinchScale(1, 100, 200)).toBe(2);
    expect(getPinchScale(2, 200, 100)).toBe(1);
    expect(getPinchScale(1.5, 0, 100)).toBe(1.5);
  });

  it("わずかな倍率の差は拡大とみなさない", () => {
    expect(isViewerZoomed(1)).toBe(false);
    expect(isViewerZoomed(1.005)).toBe(false);
    expect(isViewerZoomed(1.5)).toBe(true);
  });
});
