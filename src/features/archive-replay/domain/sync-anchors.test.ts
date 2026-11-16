import { describe, expect, it } from "vite-plus/test";

import { constraintsFromSyncAnchors } from "./sync-anchors";

describe("同期を合わせた点からCM合計を算出", () => {
  it("同じ再生期間の位置の差から再生秒数を引く", () => {
    const result = constraintsFromSyncAnchors([
      { positionSeconds: 10, playedSeconds: 10, playbackRun: 1 },
      { positionSeconds: 100, playedSeconds: 70, playbackRun: 1 },
      { positionSeconds: 150, playedSeconds: 80, playbackRun: 2 },
    ]);
    expect(result.constraints).toEqual([
      {
        fromSeconds: 10,
        toSeconds: 100,
        totalCmSeconds: 30,
        toleranceSeconds: 10,
        source: "sync-anchors",
      },
    ]);
    expect(result.invalidPairs).toEqual([]);
  });
  it("逆行や範囲を超える値を不正として返す", () => {
    const result = constraintsFromSyncAnchors([
      { positionSeconds: 10, playedSeconds: 10, playbackRun: 1 },
      { positionSeconds: 20, playedSeconds: 30, playbackRun: 1 },
      { positionSeconds: 15, playedSeconds: 35, playbackRun: 1 },
    ]);
    expect(result.constraints).toEqual([]);
    expect(result.invalidPairs).toEqual([1, 2]);
  });
});
