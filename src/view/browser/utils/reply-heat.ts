export const REPLY_HEAT_WARM_THRESHOLD = 3;
export const REPLY_HEAT_HOT_THRESHOLD = 5;
/**
 * 変更理由: 以前はミニマップだけが10件以上を別の色で示し、本文と段階がずれていた。
 * 本文・ポップアップ・ミニマップが同じ段階を使うよう、ここに3段階目を置く。
 */
export const REPLY_HEAT_BLAZE_THRESHOLD = 10;

export type ReplyHeatLevel = "none" | "warm" | "hot" | "blaze";

/**
 * 返信数に応じた強調レベルを統一して、レス番号/返信ラベル/ミニマップで同じ基準を使えるようにする。
 */
export function getReplyHeatLevel(repCount: number): ReplyHeatLevel {
  if (repCount >= REPLY_HEAT_BLAZE_THRESHOLD) {
    return "blaze";
  }
  if (repCount >= REPLY_HEAT_HOT_THRESHOLD) {
    return "hot";
  }
  if (repCount >= REPLY_HEAT_WARM_THRESHOLD) {
    return "warm";
  }
  return "none";
}

/** 強調レベルごとの色の意味トークン。CSSのクラスとミニマップの描画が同じトークンを読む。 */
export const REPLY_HEAT_COLOR_TOKENS = {
  warm: "--sys-color-res-heat-warm",
  hot: "--sys-color-res-heat-hot",
  blaze: "--sys-color-res-heat-blaze",
} as const satisfies Record<Exclude<ReplyHeatLevel, "none">, string>;
