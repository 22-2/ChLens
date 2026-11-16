import type { CmBin } from "./binning";

export interface ScoredCmBin extends CmBin {
  baseline: number;
  activityRatio: number | null;
  anchorRatio: number;
}

/** 無投稿の窓は比率を計算できないため、落ち込みとは扱わない。 */
export function scoreCmBins(bins: readonly CmBin[], baselineWindowSeconds: number): ScoredCmBin[] {
  return bins.map((bin) => {
    const counts = bins
      .filter((other) => Math.abs(other.startSeconds - bin.startSeconds) <= baselineWindowSeconds)
      .map((other) => other.count)
      .sort((a, b) => a - b);
    const middle = Math.floor(counts.length / 2);
    const baseline = counts.length % 2 ? counts[middle] : (counts[middle - 1] + counts[middle]) / 2;
    return {
      ...bin,
      baseline,
      activityRatio: baseline > 0 ? bin.count / baseline : null,
      anchorRatio: bin.count ? bin.anchorCount / bin.count : 0,
    };
  });
}
