import type { CmCue, CmPostFeatures } from "./types";

export function extractCmPostFeatures(offsetSeconds: number, text: string): CmPostFeatures {
  const normalized = text.normalize("NFKC").toLowerCase();
  const cues: CmCue[] = [];
  // CM明けやCMなしはCM中の反応として数えない。
  const returning = /cm\s*(?:明け|あけ|終了|終わり|なし|無し)/.test(normalized);
  if (/cm/.test(normalized) && !returning) cues.push("cm");
  if (/提供/.test(normalized)) cues.push("sponsor");
  if (returning || /始まった|再開|きた/.test(normalized)) cues.push("return");
  if (/[ab]パート|後半|アイキャッチ/.test(normalized)) cues.push("part");
  return { offsetSeconds, cues, hasAnchor: />>\s*\d+/.test(normalized), length: normalized.length };
}
