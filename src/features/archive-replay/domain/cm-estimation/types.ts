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
