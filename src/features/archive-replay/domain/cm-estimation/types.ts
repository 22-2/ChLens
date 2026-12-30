/**
 * 発言の向きごとの手がかり。
 * - cm: CM入り（開始候補） / during: CM中（区間内部の根拠） / return: CM明け（終了候補）
 * - absent: CMが流れていないことを示す発言（反証） / figurative: 比喩や演出への言及（根拠にしない）
 * - mention: 「CMで聞いた」などCMの内容や予定への言及（根拠にしない） / reopen: 「CM開け」（終了候補）。
 *   どちらも基準版の出力を変えないよう、基準版では従来どおり cm と同じに扱う
 * - music: OP・EDなど本編の楽曲への反応。OPとEDのどちらかわかるものは opening / ending も付ける
 * - eyecatch: アイキャッチ（入り・明けのどちらにも出る） / part-start: Bパートの開始（終了候補）
 * - part: パートへの感想（弱い補助）。書き出しの版2では、アイキャッチや「後半」への言及も含む
 * - sponsor: 提供表示 / resume: 「きた」など単独の再開反応（単独では境界を決めない）
 */
export type CmCue =
  | "cm"
  | "during"
  | "return"
  | "absent"
  | "figurative"
  | "mention"
  | "reopen"
  | "music"
  | "opening"
  | "ending"
  | "eyecatch"
  | "part-start"
  | "part"
  | "sponsor"
  | "resume";

export const CM_CUES: readonly CmCue[] = [
  "cm",
  "during",
  "return",
  "absent",
  "figurative",
  "mention",
  "reopen",
  "music",
  "opening",
  "ending",
  "eyecatch",
  "part-start",
  "part",
  "sponsor",
  "resume",
];

export interface CmPostFeatures {
  offsetSeconds: number;
  cues: readonly CmCue[];
  hasAnchor: boolean;
  length: number;
  /** 人数集計用の投稿者ID。不明なIDは入れない。 */
  authorId?: string;
  /** 取得元の系列。 */
  series?: string;
  /** 類似発言の集中を数えるための正規化キー。集計対象外の投稿は持たない。 */
  phraseKey?: string;
}

/**
 * baseline: 基準版（手がかりから順方向に探す）。
 * evidence: 改善版（根拠を積み、両側から探して組み合わせを選ぶ）。正解データで評価するまで比較用。
 */
export type CmEstimationMethod = "baseline" | "evidence";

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
  /**
   * 利用者が開始・終了を編集したか。承認状態とは独立に持ち、
   * 承認前に推定し直しても編集した境界を失わないようにする。
   */
  userEdited?: boolean;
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
