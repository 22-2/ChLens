import { checkCmTotals } from "./total-check";
import type { CmSegment, CmTotalConstraint } from "./types";

interface Range {
  startSeconds: number;
  endSeconds: number;
}

function unionLength(ranges: readonly Range[]): number {
  const sorted = ranges
    .filter((range) => range.endSeconds > range.startSeconds)
    .slice()
    .sort((a, b) => a.startSeconds - b.startSeconds);
  let end = Number.NEGATIVE_INFINITY;
  let total = 0;
  for (const range of sorted) {
    total += Math.max(0, range.endSeconds - Math.max(end, range.startSeconds));
    end = Math.max(end, range.endSeconds);
  }
  return total;
}

/**
 * 重複をまとめた秒数と、IoUに基づく一対一対応を別々に評価する。
 * checkpoints には同期点など、そこまでの累積除外秒数を比べたい時刻を渡す。
 */
export function evaluateCmSegments(
  segments: readonly CmSegment[],
  truth: readonly Range[],
  constraints: readonly CmTotalConstraint[],
  checkpoints: readonly number[] = [],
) {
  const predicted = segments.filter(
    (segment) => segment.status !== "rejected" && segment.endSeconds > segment.startSeconds,
  );
  const validTruth = truth.filter((segment) => segment.endSeconds > segment.startSeconds);
  const pairs = predicted
    .flatMap((segment, predictedIndex) =>
      validTruth.map((actual, truthIndex) => {
        const overlap = Math.max(
          0,
          Math.min(segment.endSeconds, actual.endSeconds) -
            Math.max(segment.startSeconds, actual.startSeconds),
        );
        const union =
          segment.endSeconds -
          segment.startSeconds +
          actual.endSeconds -
          actual.startSeconds -
          overlap;
        return { predictedIndex, truthIndex, iou: overlap / union };
      }),
    )
    .filter((pair) => pair.iou >= 0.5)
    .sort((a, b) => b.iou - a.iou);
  const usedPredicted = new Set<number>();
  const usedTruth = new Set<number>();
  const errors: number[] = [];
  // 符号付き誤差は正なら遅すぎ、負なら早すぎ。開始と終了で傾向が違うため別々に持つ。
  const startErrors: number[] = [];
  const endErrors: number[] = [];
  const lengthErrors: number[] = [];
  for (const pair of pairs) {
    if (usedPredicted.has(pair.predictedIndex) || usedTruth.has(pair.truthIndex)) continue;
    usedPredicted.add(pair.predictedIndex);
    usedTruth.add(pair.truthIndex);
    const found = predicted[pair.predictedIndex];
    const actual = validTruth[pair.truthIndex];
    errors.push(
      Math.abs(found.startSeconds - actual.startSeconds),
      Math.abs(found.endSeconds - actual.endSeconds),
    );
    startErrors.push(found.startSeconds - actual.startSeconds);
    endErrors.push(found.endSeconds - actual.endSeconds);
    lengthErrors.push(
      Math.abs(found.endSeconds - found.startSeconds - (actual.endSeconds - actual.startSeconds)),
    );
  }
  const intersections = predicted.flatMap((segment) =>
    validTruth.map((actual) => ({
      startSeconds: Math.max(segment.startSeconds, actual.startSeconds),
      endSeconds: Math.min(segment.endSeconds, actual.endSeconds),
    })),
  );
  return {
    matches: usedPredicted.size,
    precision: predicted.length ? usedPredicted.size / predicted.length : null,
    recall: validTruth.length ? usedTruth.size / validTruth.length : null,
    meanBoundaryErrorSeconds: errors.length
      ? errors.reduce((sum, error) => sum + error, 0) / errors.length
      : null,
    maxBoundaryErrorSeconds: errors.length ? Math.max(...errors) : null,
    falsePositiveSeconds: unionLength(predicted) - unionLength(intersections),
    /** 正解のCMのうち、どの候補にも含まれなかった秒数。 */
    missedSeconds: unionLength(validTruth) - unionLength(intersections),
    meanStartErrorSeconds: average(startErrors),
    meanEndErrorSeconds: average(endErrors),
    meanLengthErrorSeconds: average(lengthErrors),
    /** 各時刻までの累積除外秒数の差（推定 - 正解）。復帰後のずれの蓄積を見る。 */
    cumulativeDifferences: checkpoints.map((seconds) => ({
      seconds,
      differenceSeconds:
        unionLength(clipBefore(predicted, seconds)) - unionLength(clipBefore(validTruth, seconds)),
    })),
    totalChecks: checkCmTotals(predicted, constraints),
  };
}

function average(values: readonly number[]): number | null {
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
}

function clipBefore(ranges: readonly Range[], seconds: number): Range[] {
  return ranges.map((range) => ({
    startSeconds: range.startSeconds,
    endSeconds: Math.min(range.endSeconds, seconds),
  }));
}
