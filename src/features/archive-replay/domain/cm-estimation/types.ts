export type CmCue = "cm" | "sponsor" | "return" | "part";

export interface CmPostFeatures {
  offsetSeconds: number;
  cues: readonly CmCue[];
  hasAnchor: boolean;
  length: number;
}

export interface CmTotalConstraint {
  fromSeconds: number;
  toSeconds: number;
  totalCmSeconds: number;
  toleranceSeconds: number;
  source: "stream-length" | "sync-anchors";
}

export interface CmSegment {
  id: string;
  startSeconds: number;
  endSeconds: number;
  confidence: number;
  reasons: readonly string[];
  status: "candidate" | "approved" | "rejected";
}

export interface CmEstimationParams {
  binSeconds: number;
  baselineWindowSeconds: number;
  minSegmentSeconds: number;
  maxSegmentSeconds: number;
  startLeadSeconds: number;
  endLeadSeconds: number;
  proposalMinConfidence: number;
  activityDropRatio: number;
  recoveryRatio: number;
  cueConfidence: number;
  sponsorConfidence: number;
  activityConfidence: number;
  /** 本編復帰の根拠にするレスの急増を数える窓の長さ。 */
  surgeWindowSeconds: number;
  /** 急増かどうかを比べる、直前の勢いを測る長さ。 */
  surgeBaselineSeconds: number;
  surgeMinScore: number;
  surgeMinCount: number;
  /** 芯からこの秒数の間の急増は、CM入りへの反応として復帰の根拠にしない。 */
  surgeGuardSeconds: number;
}

export const DEFAULT_CM_ESTIMATION_PARAMS: CmEstimationParams = {
  binSeconds: 5,
  baselineWindowSeconds: 120,
  minSegmentSeconds: 15,
  maxSegmentSeconds: 240,
  startLeadSeconds: 15,
  endLeadSeconds: 5,
  proposalMinConfidence: 0.5,
  activityDropRatio: 0.35,
  recoveryRatio: 0.8,
  cueConfidence: 0.65,
  sponsorConfidence: 0.55,
  activityConfidence: 0.2,
  surgeWindowSeconds: 5,
  surgeBaselineSeconds: 60,
  surgeMinScore: 4,
  surgeMinCount: 5,
  surgeGuardSeconds: 10,
};
