import { describe, expect, it } from "vite-plus/test";

import { binCmPosts } from "./binning";
import { extractCmPostFeatures } from "./post-features";
import { scoreCmBins } from "./scoring";

describe("CM推定の集計", () => {
  it("終了境界を含めず、5秒ごとに手がかりとアンカーを集計する", () => {
    const posts = [
      extractCmPostFeatures(0, "CM >>1"),
      extractCmPostFeatures(5, "提供"),
      extractCmPostFeatures(10, "CM"),
      extractCmPostFeatures(-1, "CM"),
    ];
    const bins = binCmPosts(posts, 10, 5);
    expect(bins.map((bin) => bin.count)).toEqual([1, 1]);
    expect(bins[0]).toMatchObject({ anchorCount: 1, cues: { cm: 1 } });
    expect(bins[1].cues.sponsor).toBe(1);
  });

  it("周辺の中央値に対する勢いを求め、無投稿なら比率を出さない", () => {
    const posts = [0, 0, 5, 10, 10, 10].map((offset) => extractCmPostFeatures(offset, "本文"));
    expect(scoreCmBins(binCmPosts(posts, 15, 5), 10).map((bin) => bin.activityRatio)).toEqual([
      1, 0.5, 1.5,
    ]);
    expect(scoreCmBins(binCmPosts([], 5, 5), 10)[0].activityRatio).toBeNull();
  });
});
