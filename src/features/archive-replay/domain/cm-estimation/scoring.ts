import type { CmBin } from "./binning";

/** 1窓あたりの基準件数がこれ未満だと、1件の増減で比率が大きく動くため比較しない。 */
const MIN_BASELINE_COUNT = 1;

export interface ScoredCmBin extends CmBin {
  baseline: number;
  activityRatio: number | null;
  anchorRatio: number;
}

/**
 * 無投稿の窓は比率を計算できないため、落ち込みとは扱わない。
 * 取得範囲外や判別できない空白の窓は基準にも比較対象にも使わない。
 * 基準の窓が少ない・基準の件数が小さい場合も、比率がぶれるため欠測として扱う。
 */
export function scoreCmBins(bins: readonly CmBin[], baselineWindowSeconds: number): ScoredCmBin[] {
  const binSeconds = bins.length > 1 ? bins[1].startSeconds - bins[0].startSeconds : 1;
  const minBaselineBins = Math.max(1, Math.floor(baselineWindowSeconds / binSeconds));
  return bins.map((bin) => {
    const counts = bins
      .filter(
        (other) =>
          other.observed &&
          Math.abs(other.startSeconds - bin.startSeconds) <= baselineWindowSeconds,
      )
      .map((other) => other.count)
      .sort((a, b) => a - b);
    const middle = Math.floor(counts.length / 2);
    const baseline = !counts.length
      ? 0
      : counts.length % 2
        ? counts[middle]
        : (counts[middle - 1] + counts[middle]) / 2;
    return {
      ...bin,
      baseline,
      activityRatio:
        bin.observed && counts.length >= minBaselineBins && baseline >= MIN_BASELINE_COUNT
          ? bin.count / baseline
          : null,
      anchorRatio: bin.count ? bin.anchorCount / bin.count : 0,
    };
  });
}
