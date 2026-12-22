import { detectThreadGaps } from "../thread-collection/gap-detection";
import type { CmPostFeatures } from "./types";

export interface CmTimeRange {
  startSeconds: number;
  endSeconds: number;
}

export type CmUnobservedReason =
  /** 最初のレスより前・最後のレスより後。取得範囲外で、投稿ゼロとは区別する。 */
  | "outside-range"
  /** 取得したスレの間に空白がある。前後スレの補完後に再計算する。 */
  | "thread-gap"
  /** 同じスレ内で投稿が長く途切れた。取得漏れか静かな場面かを判別できない。 */
  | "silence";

export interface CmUnobservedRange extends CmTimeRange {
  reason: CmUnobservedReason;
}

export interface CmCoverage {
  observed: readonly CmTimeRange[];
  unobserved: readonly CmUnobservedRange[];
}

export interface CmCoverageParams {
  /** これより短い無投稿はCM中の静けさとしてもあり得るため、観測済みとして扱う。 */
  minSilenceSeconds: number;
  /** 平均の投稿間隔の何倍を超えたら判別できない空白とするか。 */
  silenceIntervalRatio: number;
}

export const DEFAULT_CM_COVERAGE_PARAMS: CmCoverageParams = {
  minSilenceSeconds: 60,
  silenceIntervalRatio: 20,
};

/**
 * 取得漏れ・範囲外・投稿ゼロを区別し、観測できた範囲だけを勢いの比較に使えるようにする。
 * 冒頭のまだ取得していない時間を「勢いの低下」と数えると、CM候補を誤って作るため。
 */
export function detectCmCoverage(
  posts: readonly CmPostFeatures[],
  durationSeconds: number,
  knownGaps: readonly CmTimeRange[] = [],
  params: CmCoverageParams = DEFAULT_CM_COVERAGE_PARAMS,
): CmCoverage {
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) {
    return { observed: [], unobserved: [] };
  }
  const offsets = posts
    .map((post) => post.offsetSeconds)
    .filter((offset) => Number.isFinite(offset) && offset >= 0 && offset < durationSeconds)
    .sort((a, b) => a - b);
  if (!offsets.length) {
    return {
      observed: [],
      unobserved: [{ startSeconds: 0, endSeconds: durationSeconds, reason: "outside-range" }],
    };
  }
  const unobserved: CmUnobservedRange[] = [];
  const first = offsets[0];
  const last = offsets.at(-1)!;
  if (first > 0) unobserved.push({ startSeconds: 0, endSeconds: first, reason: "outside-range" });
  if (last < durationSeconds) {
    unobserved.push({ startSeconds: last, endSeconds: durationSeconds, reason: "outside-range" });
  }
  for (const gap of detectSeriesGaps(posts, params.minSilenceSeconds)) {
    unobserved.push({ ...gap, reason: "thread-gap" });
  }
  for (const gap of knownGaps) {
    unobserved.push({ ...gap, reason: "thread-gap" });
  }
  const meanInterval = (last - first) / Math.max(1, offsets.length - 1);
  const silenceSeconds = Math.max(
    params.minSilenceSeconds,
    meanInterval * params.silenceIntervalRatio,
  );
  for (let index = 1; index < offsets.length; index++) {
    if (offsets[index] - offsets[index - 1] > silenceSeconds) {
      unobserved.push({
        startSeconds: offsets[index - 1],
        endSeconds: offsets[index],
        reason: "silence",
      });
    }
  }
  const merged = mergeUnobserved(unobserved, durationSeconds);
  return { observed: invertRanges(merged, durationSeconds), unobserved: merged };
}

/** 系列（スレ）ごとの投稿範囲の間にある空白。系列が1つなら空になる。 */
function detectSeriesGaps(posts: readonly CmPostFeatures[], minimumGapSeconds: number) {
  const ranges = new Map<string, CmTimeRange>();
  for (const post of posts) {
    if (!post.series || !Number.isFinite(post.offsetSeconds)) continue;
    const range = ranges.get(post.series);
    if (!range) {
      ranges.set(post.series, { startSeconds: post.offsetSeconds, endSeconds: post.offsetSeconds });
      continue;
    }
    range.startSeconds = Math.min(range.startSeconds, post.offsetSeconds);
    range.endSeconds = Math.max(range.endSeconds, post.offsetSeconds);
  }
  if (ranges.size < 2) return [];
  return detectThreadGaps([...ranges.values()], minimumGapSeconds);
}

function mergeUnobserved(
  ranges: readonly CmUnobservedRange[],
  durationSeconds: number,
): CmUnobservedRange[] {
  const sorted = ranges
    .map((range) => ({
      ...range,
      startSeconds: Math.max(0, range.startSeconds),
      endSeconds: Math.min(durationSeconds, range.endSeconds),
    }))
    .filter((range) => range.endSeconds > range.startSeconds)
    .sort((a, b) => a.startSeconds - b.startSeconds);
  const merged: CmUnobservedRange[] = [];
  for (const range of sorted) {
    const previous = merged.at(-1);
    if (previous && range.startSeconds <= previous.endSeconds) {
      previous.endSeconds = Math.max(previous.endSeconds, range.endSeconds);
      continue;
    }
    merged.push({ ...range });
  }
  return merged;
}

function invertRanges(ranges: readonly CmTimeRange[], durationSeconds: number): CmTimeRange[] {
  const observed: CmTimeRange[] = [];
  let cursor = 0;
  for (const range of ranges) {
    if (range.startSeconds > cursor) {
      observed.push({ startSeconds: cursor, endSeconds: range.startSeconds });
    }
    cursor = Math.max(cursor, range.endSeconds);
  }
  if (cursor < durationSeconds)
    observed.push({ startSeconds: cursor, endSeconds: durationSeconds });
  return observed;
}

/**
 * 区間が判別できない空白へ toleranceSeconds を超えて入り込むか。
 * 開始・終了は投稿の遅れを見込んで前へずらすため、その分の重なりは許す。
 */
export function overlapsUnobserved(
  range: CmTimeRange,
  coverage: CmCoverage,
  toleranceSeconds = 0,
): boolean {
  return coverage.unobserved.some(
    (gap) =>
      Math.min(gap.endSeconds, range.endSeconds) - Math.max(gap.startSeconds, range.startSeconds) >
      toleranceSeconds,
  );
}
