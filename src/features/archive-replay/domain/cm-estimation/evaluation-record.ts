import { isCmProposalCandidate } from "../cm-proposal";
import { type CmTimeRange, detectCmCoverage } from "./coverage";
import { estimateCmSegments } from "./estimate-cm-segments";
import { estimateCmSegmentsWithEvidence } from "./estimate-with-evidence";
import {
  type CmScopedEvaluation,
  evaluateCmWithinScope,
  intersectRanges,
} from "./evaluation-scope";
import { type CmExportedRecord, toKnowledge } from "./exported-record";
import { type CmSegment, DEFAULT_CM_ESTIMATION_PARAMS } from "./types";

/**
 * 映像の確認結果。書き出した記録とは別に作る。
 * 記録に入る承認済みの区間は推定を見て選んだものなので、正解には使わない。
 */
export interface CmReview {
  truth: readonly CmTimeRange[];
  confirmed: readonly CmTimeRange[];
  unconfirmed?: readonly (CmTimeRange & { reason: string })[];
  syncPoints?: readonly number[];
}

export interface CmRecordScore {
  method:
    | "baseline"
    | "evidence"
    | "evidence-with-constraints"
    /** 対象回より前の確認済みの回だけで作った辞書を使う。 */
    | "evidence-with-previous"
    /** 対象回を除く、確認済みの回すべてで作った辞書を使う。 */
    | "evidence-with-others";
  /** 採用の判定は、利用者へ実際に提案する候補で行う。 */
  target: "proposals" | "all";
  evaluation: CmScopedEvaluation;
}

/** 版1には投稿者・定型文・スレの関係がなく、改善版の推定を再現できない。 */
const SUPPORTED_VERSIONS: readonly number[] = [2, 3, 4];

/** 同じ入力と同じ範囲で、基準版・改善版の提案と全候補を採点する。 */
export function scoreCmRecord(record: CmExportedRecord, review: CmReview): CmRecordScore[] {
  if (!SUPPORTED_VERSIONS.includes(record.version)) {
    throw new RangeError(`CM記録の版${record.version}は採点できません（対応: 版2〜版4）`);
  }
  for (const range of [...review.truth, ...review.confirmed, ...(review.unconfirmed ?? [])]) {
    if (!(range.startSeconds >= 0 && range.startSeconds < range.endSeconds)) {
      throw new RangeError(
        `確認結果の範囲が不正です（${range.startSeconds}〜${range.endSeconds}秒）`,
      );
    }
  }
  const conflicts = intersectRanges(review.confirmed, review.unconfirmed ?? []);
  if (conflicts.length) {
    const [{ startSeconds, endSeconds }] = conflicts;
    throw new RangeError(
      `確認済みと未確認の範囲が重なっています（${startSeconds}〜${endSeconds}秒）`,
    );
  }

  const { posts, durationSeconds } = record;
  const constraints = record.constraints ?? [];
  const estimates: { method: CmRecordScore["method"]; segments: CmSegment[] }[] = [
    { method: "baseline", segments: estimateCmSegments(posts, durationSeconds) },
    { method: "evidence", segments: estimateCmSegmentsWithEvidence(posts, durationSeconds) },
  ];
  if (constraints.length) {
    estimates.push({
      method: "evidence-with-constraints",
      segments: estimateCmSegmentsWithEvidence(posts, durationSeconds, { constraints }),
    });
  }
  // 辞書の効果だけを見られるよう、合計の制約とは組み合わせない。
  for (const dictionary of record.dictionaries ?? []) {
    estimates.push({
      method: `evidence-with-${dictionary.scope}`,
      segments: estimateCmSegmentsWithEvidence(posts, durationSeconds, {
        knowledge: toKnowledge(dictionary),
      }),
    });
  }
  const scope = intersectRanges(
    review.confirmed,
    detectCmCoverage(posts, durationSeconds).observed,
  );
  return estimates.flatMap(({ method, segments }) => {
    const proposals = segments.filter((segment) =>
      isCmProposalCandidate(segment, DEFAULT_CM_ESTIMATION_PARAMS.proposalMinConfidence),
    );
    return [
      { method, target: "proposals" as const, segments: proposals },
      { method, target: "all" as const, segments },
    ].map(({ segments: targets, ...rest }) => ({
      ...rest,
      evaluation: evaluateCmWithinScope({
        segments: targets,
        truth: review.truth,
        scope,
        syncPoints: review.syncPoints,
      }),
    }));
  });
}
