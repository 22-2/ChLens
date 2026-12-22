import {
  type CmEstimationParams,
  type CmPostFeatures,
  DEFAULT_CM_ESTIMATION_PARAMS,
} from "./types";

export interface CmSurge {
  /** 急増が始まった秒。窓の先頭ではなく、件数がはっきり増えた最初の1秒にする。 */
  onsetSeconds: number;
  /** 直前の勢いから見た件数の意外さ（ポアソン近似のzスコア）。 */
  score: number;
  count: number;
}

export type CmSurgeParams = Pick<
  CmEstimationParams,
  "surgeWindowSeconds" | "surgeBaselineSeconds" | "surgeMinScore" | "surgeMinCount"
>;

function median(values: readonly number[]): number {
  if (!values.length) return 0;
  const sorted = values.slice().sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

/**
 * 本編へ戻ったときは、台詞の復唱など同じ場面への反応が数秒に集まる（§11）。
 * 勢いの絶対量はスレや番組で大きく違うため、直前の勢いに対する急増として見つける。
 */
export function detectCmSurges(
  posts: readonly CmPostFeatures[],
  durationSeconds: number,
  params: CmSurgeParams = DEFAULT_CM_ESTIMATION_PARAMS,
): CmSurge[] {
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) return [];
  // 境界を秒単位で詰めるため、5秒の集計より細かい1秒ごとに数える。
  const counts = Array.from<number>({ length: Math.ceil(durationSeconds) }).fill(0);
  for (const post of posts) {
    if (
      !Number.isFinite(post.offsetSeconds) ||
      post.offsetSeconds < 0 ||
      post.offsetSeconds >= durationSeconds
    )
      continue;
    counts[Math.floor(post.offsetSeconds)]++;
  }
  const total = counts.reduce((sum, count) => sum + count, 0);
  if (!total) return [];
  // CMや静かな場面の直後は直前の中央値がほぼ0になり、わずかな投稿でも急増に見える。
  // 全体の平均の半分を下限にして、本編の通常の勢いに戻っただけの場面を拾わないようにする。
  const minRate = (total / counts.length) * 0.5;
  const surges: CmSurge[] = [];
  let current: (CmSurge & { lastIndex: number }) | undefined;
  for (let index = 0; index + params.surgeWindowSeconds <= counts.length; index++) {
    const window = counts.slice(index, index + params.surgeWindowSeconds);
    const count = window.reduce((sum, value) => sum + value, 0);
    // 平均だと急増そのものが基準を押し上げるため、直前の中央値を使う。
    const rate = Math.max(
      minRate,
      median(counts.slice(Math.max(0, index - params.surgeBaselineSeconds), index)),
    );
    const expected = rate * params.surgeWindowSeconds;
    const score = (count - expected) / Math.sqrt(expected + 1);
    const elevated = count >= params.surgeMinCount && score >= params.surgeMinScore;
    if (!elevated) {
      // 窓が1秒ずつずれるので、窓の長さを超えて途切れたら別の急増とする。
      if (current && index - current.lastIndex > params.surgeWindowSeconds) {
        surges.push(current);
        current = undefined;
      }
      continue;
    }
    if (current) {
      current.lastIndex = index;
      if (score > current.score) Object.assign(current, { score, count });
      continue;
    }
    const threshold = rate + 2 * Math.sqrt(rate) + 1;
    const onsetOffset = window.findIndex((value) => value > threshold);
    current = {
      onsetSeconds: index + Math.max(0, onsetOffset),
      score,
      count,
      lastIndex: index,
    };
  }
  if (current) surges.push(current);
  return surges.map(({ onsetSeconds, score, count }) => ({ onsetSeconds, score, count }));
}
