import type { CmTimeRange } from "./coverage";
import { evaluateCmSegments } from "./evaluation";
import { unionLength } from "./ranges";
import type { CmSegment } from "./types";

export interface CmEvaluationScopeInput {
  segments: readonly CmSegment[];
  /** 映像で確かめたCM。自動提案の承認履歴からは作らない。 */
  truth: readonly CmTimeRange[];
  /** 映像で確かめ、かつ実況も観測できた範囲。この外は本編ともCMともみなさない。 */
  scope: readonly CmTimeRange[];
  /** 映像と時刻を合わせた同期点。累積のずれを測り始める位置と、測る位置に使う。 */
  syncPoints?: readonly number[];
}

export interface CmScopedEvaluation {
  /** 採点の対象にした秒数。 */
  confirmedSeconds: number;
  /** 区間の一致を判定した推定・正解の数。 */
  predictedCount: number;
  truthCount: number;
  /** 範囲の端で切れるなどして、一致を判定できなかった推定・正解の数。 */
  undecidedPredictedCount: number;
  undecidedTruthCount: number;
  matches: number;
  precision: number | null;
  recall: number | null;
  falsePositiveSeconds: number | null;
  missedSeconds: number | null;
  meanStartErrorSeconds: number | null;
  meanEndErrorSeconds: number | null;
  meanLengthErrorSeconds: number | null;
  /** 同期点ごとの累積除外秒数の差（推定 - 正解）のうち、絶対値が最大のもの。 */
  maxCumulativeDifferenceSeconds: number | null;
  /** 本編を最も長く飛ばす推定。個別に原因を確認するために残す。 */
  worstFalsePositive: { startSeconds: number; endSeconds: number; seconds: number } | null;
}

interface Placed<T extends CmTimeRange> {
  item: T;
  pieces: CmTimeRange[];
  /** 全体が一つの確認済み範囲に収まるか。切れた区間の端は、本当の境界ではない。 */
  whole: boolean;
}

/**
 * 推定と正解を確認済みの範囲に揃えてから採点する。
 * 秒数の比較は範囲内に切り詰めた区間で行い、一致と境界誤差は全体が範囲に収まる区間だけで測る。
 * 未確認の時間を本編とみなすと、そこにある正しい提案まで誤除外に数えてしまうため。
 */
export function evaluateCmWithinScope(input: CmEvaluationScopeInput): CmScopedEvaluation {
  const scope = mergeRanges(input.scope);
  const predicted = input.segments
    .filter((segment) => segment.status !== "rejected")
    .map((item) => place(item, scope))
    .filter(hasPieces);
  const truth = mergeRanges(input.truth)
    .map((item) => place(item, scope))
    .filter(hasPieces);

  const decidedPredicted = predicted.filter((item) => isDecidable(item, truth));
  const decidedTruth = truth.filter((item) => isDecidable(item, predicted));
  const matched = evaluateCmSegments(
    decidedPredicted.map(({ item }) => item),
    decidedTruth.map(({ item }) => item),
    [],
  );

  const predictedPieces = predicted.flatMap(({ pieces }) => pieces);
  const truthPieces = truth.flatMap(({ pieces }) => pieces);
  const hitSeconds = unionLength(intersectRanges(predictedPieces, truthPieces));
  const confirmedSeconds = unionLength(scope);
  const seconds = (value: number) => (confirmedSeconds > 0 ? value : null);
  return {
    confirmedSeconds,
    predictedCount: decidedPredicted.length,
    truthCount: decidedTruth.length,
    undecidedPredictedCount: predicted.length - decidedPredicted.length,
    undecidedTruthCount: truth.length - decidedTruth.length,
    matches: matched.matches,
    precision: matched.precision,
    recall: matched.recall,
    falsePositiveSeconds: seconds(unionLength(predictedPieces) - hitSeconds),
    missedSeconds: seconds(unionLength(truthPieces) - hitSeconds),
    meanStartErrorSeconds: matched.meanStartErrorSeconds,
    meanEndErrorSeconds: matched.meanEndErrorSeconds,
    meanLengthErrorSeconds: matched.meanLengthErrorSeconds,
    maxCumulativeDifferenceSeconds: measureCumulativeDifference(
      predictedPieces,
      truthPieces,
      scope,
      input.syncPoints ?? [],
    ),
    worstFalsePositive: findWorstFalsePositive(predicted, truthPieces),
  };
}

/** 確認済みの範囲と観測できた範囲の両方に入る時間。 */
export function intersectRanges(
  a: readonly CmTimeRange[],
  b: readonly CmTimeRange[],
): CmTimeRange[] {
  return mergeRanges(
    a.flatMap((left) =>
      b.map((right) => ({
        startSeconds: Math.max(left.startSeconds, right.startSeconds),
        endSeconds: Math.min(left.endSeconds, right.endSeconds),
      })),
    ),
  );
}

function mergeRanges(ranges: readonly CmTimeRange[]): CmTimeRange[] {
  const merged: CmTimeRange[] = [];
  const sorted = ranges
    .filter((range) => range.endSeconds > range.startSeconds)
    .sort((a, b) => a.startSeconds - b.startSeconds);
  for (const { startSeconds, endSeconds } of sorted) {
    const previous = merged.at(-1);
    if (previous && startSeconds <= previous.endSeconds) {
      previous.endSeconds = Math.max(previous.endSeconds, endSeconds);
    } else {
      merged.push({ startSeconds, endSeconds });
    }
  }
  return merged;
}

function place<T extends CmTimeRange>(item: T, scope: readonly CmTimeRange[]): Placed<T> {
  return {
    item,
    pieces: intersectRanges([item], scope),
    whole: scope.some(
      (range) => range.startSeconds <= item.startSeconds && item.endSeconds <= range.endSeconds,
    ),
  };
}

function hasPieces(placed: Placed<CmTimeRange>): boolean {
  return placed.pieces.length > 0;
}

/**
 * 一致したかどうかを決められる区間か。
 * 範囲の端で切れた区間に加え、切れた相手としか重ならない区間も、相手の本当の長さが
 * わからず一致とも不一致とも言えないため外す。
 */
function isDecidable(target: Placed<CmTimeRange>, others: readonly Placed<CmTimeRange>[]): boolean {
  if (!target.whole) return false;
  const touching = others.filter((other) => intersectRanges([target.item], [other.item]).length);
  return touching.length === 0 || touching.some((other) => other.whole);
}

/**
 * 同期点から同期点までの累積のずれを測る。
 * 未確認の時間をまたぐと、その間に何秒除外すべきだったか分からないため、次の同期点から測り直す。
 */
function measureCumulativeDifference(
  predicted: readonly CmTimeRange[],
  truth: readonly CmTimeRange[],
  scope: readonly CmTimeRange[],
  syncPoints: readonly number[],
): number | null {
  const differences = scope.flatMap((range) => {
    const points = syncPoints
      .filter((point) => range.startSeconds <= point && point <= range.endSeconds)
      .sort((a, b) => a - b);
    const [origin, ...rest] = points;
    return rest.map((point) => {
      const within = { startSeconds: origin, endSeconds: point };
      return unionLength(predicted, within) - unionLength(truth, within);
    });
  });
  return differences.length
    ? differences.reduce((worst, value) => (Math.abs(value) > Math.abs(worst) ? value : worst))
    : null;
}

function findWorstFalsePositive(
  predicted: readonly Placed<CmSegment>[],
  truthPieces: readonly CmTimeRange[],
): CmScopedEvaluation["worstFalsePositive"] {
  let worst: CmScopedEvaluation["worstFalsePositive"] = null;
  for (const { item, pieces } of predicted) {
    const seconds = unionLength(pieces) - unionLength(intersectRanges(pieces, truthPieces));
    if (seconds > (worst?.seconds ?? 0)) {
      worst = { startSeconds: item.startSeconds, endSeconds: item.endSeconds, seconds };
    }
  }
  return worst;
}
