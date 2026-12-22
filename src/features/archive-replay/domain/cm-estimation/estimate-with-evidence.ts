import {
  type CmEvidenceParams,
  type CmPhraseKnowledge,
  DEFAULT_CM_EVIDENCE_PARAMS,
  scoreCmEvidence,
} from "./bin-evidence";
import { binCmPosts } from "./binning";
import { type CmTimeRange, detectCmCoverage } from "./coverage";
import { detectPhraseBursts } from "./phrase-bursts";
import { scoreCmBins } from "./scoring";
import {
  type CmCandidate,
  type CmCandidateParams,
  DEFAULT_CM_CANDIDATE_PARAMS,
  generateCmCandidates,
} from "./segment-candidates";
import {
  type CmSelectionParams,
  DEFAULT_CM_SELECTION_PARAMS,
  selectCmCandidates,
} from "./selection";
import { detectCmSurges } from "./surge";
import {
  type CmEstimationParams,
  type CmPostFeatures,
  type CmSegment,
  type CmTotalConstraint,
  DEFAULT_CM_ESTIMATION_PARAMS,
} from "./types";

export interface CmEvidenceEstimationOptions {
  params?: CmEstimationParams;
  evidenceParams?: CmEvidenceParams;
  candidateParams?: CmCandidateParams;
  selectionParams?: CmSelectionParams;
  knownGaps?: readonly CmTimeRange[];
  constraints?: readonly CmTotalConstraint[];
  /** 承認済み・手動の区間。固定し、重なる候補を作らない。 */
  locked?: readonly CmTimeRange[];
  /** 編集済みで未承認の区間は、候補との重複だけを判定する。 */
  edited?: readonly CmTimeRange[];
  /** 却下済みの区間。同じ範囲を再提案しない。 */
  rejected?: readonly CmTimeRange[];
  knowledge?: CmPhraseKnowledge;
}

/** 得点をこの値で割って確信度の目安にする。入り・明けが1人ずつそろった程度で0.5を超える。 */
const CONFIDENCE_SCALE = 3;

/**
 * 根拠を5秒ごとに積み、開始・終了の両側から探した候補から重ならない組み合わせを選ぶ。
 * 基準版（estimateCmSegments）と同じ入力で比べられるよう、出力の形は揃えている。
 */
export function estimateCmSegmentsWithEvidence(
  posts: readonly CmPostFeatures[],
  durationSeconds: number,
  options: CmEvidenceEstimationOptions = {},
): CmSegment[] {
  const params = options.params ?? DEFAULT_CM_ESTIMATION_PARAMS;
  const candidateParams = options.candidateParams ?? DEFAULT_CM_CANDIDATE_PARAMS;
  const selectionParams = options.selectionParams ?? DEFAULT_CM_SELECTION_PARAMS;
  const coverage = detectCmCoverage(posts, durationSeconds, options.knownGaps);
  const bins = scoreCmBins(
    binCmPosts(posts, durationSeconds, params.binSeconds, coverage),
    params.baselineWindowSeconds,
  );
  if (!bins.length) return [];
  const surges = detectCmSurges(posts, durationSeconds, params);
  const evidence = scoreCmEvidence(
    {
      bins,
      binSeconds: params.binSeconds,
      surges,
      bursts: detectPhraseBursts(posts),
      posts,
      ...(options.knowledge ? { knowledge: options.knowledge } : {}),
    },
    options.evidenceParams ?? DEFAULT_CM_EVIDENCE_PARAMS,
  );
  const candidates = generateCmCandidates(
    evidence,
    params.binSeconds,
    surges,
    coverage,
    candidateParams,
  ).map((candidate) => ({
    ...candidate,
    endSeconds: Math.min(durationSeconds, candidate.endSeconds),
  }));
  const complete = candidates.filter(isComplete);
  const edited = options.edited ?? [];
  const selected = selectCmCandidates(
    {
      candidates: complete,
      edited,
      locked: options.locked ?? [],
      rejected: options.rejected ?? [],
      constraints: options.constraints ?? [],
      unobserved: coverage.unobserved,
    },
    selectionParams,
  );
  // 片側の境界が不明な候補や空白をまたぐ候補は、選んだ区間と重ならないものだけを参考表示にする。
  const references = selectCmCandidates(
    {
      candidates: candidates.filter((candidate) => !isComplete(candidate)),
      edited,
      locked: [...(options.locked ?? []), ...selected],
      rejected: options.rejected ?? [],
    },
    selectionParams,
  );
  return [...selected, ...references]
    .sort((a, b) => a.startSeconds - b.startSeconds)
    .map((candidate) => toSegment(candidate, params));
}

function isComplete(candidate: CmCandidate): boolean {
  return candidate.hasStart && candidate.hasEnd && !candidate.crossesGap;
}

function toSegment(candidate: CmCandidate, params: CmEstimationParams): CmSegment {
  const reasons = [
    ...candidate.startKinds.map((kind) => `start:${kind}`),
    ...candidate.insideKinds.map((kind) => `inside:${kind}`),
    ...candidate.endKinds.map((kind) => `end:${kind}`),
    ...candidate.counterKinds.map((kind) => `counter:${kind}`),
  ];
  if (!candidate.hasStart) reasons.push("missing-start");
  if (!candidate.hasEnd) reasons.push("missing-recovery");
  if (candidate.crossesGap) reasons.push("unobserved-gap");
  const confidence = isComplete(candidate)
    ? clamp(candidate.score / CONFIDENCE_SCALE)
    : Math.min(params.activityConfidence, clamp(candidate.score / CONFIDENCE_SCALE));
  const startSeconds = Math.round(candidate.startSeconds);
  const endSeconds = Math.round(candidate.endSeconds);
  return {
    id: `cm-${startSeconds}-${endSeconds}`,
    startSeconds: candidate.startSeconds,
    endSeconds: candidate.endSeconds,
    confidence,
    reasons,
    status: "candidate",
  };
}

function clamp(value: number): number {
  return Math.max(0, Math.min(1, value));
}
