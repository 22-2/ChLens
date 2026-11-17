import type { CmCue, CmPostFeatures } from "./types";

export function extractCmPostFeatures(offsetSeconds: number, text: string): CmPostFeatures {
  const normalized = text.normalize("NFKC").toLowerCase();
  const cues: CmCue[] = [];
  // 放送中のCMを否定する発言は、CM中や復帰の証拠にならない。
  const absent = /cm\s*(?:が|は|も)?\s*(?:ない|無い|なし|無し|こない|来ない)/.test(normalized);
  const returning = /cm\s*(?:明け|あけ|終了|終わり)/.test(normalized);
  if (/cm/.test(normalized) && !returning && !absent) cues.push("cm");
  // 一般的な動詞としての「提供する」はスポンサー表示への反応と区別する。
  if (/提供(?!\s*(?:する|した|して|しろ|しよう))/.test(normalized)) cues.push("sponsor");
  if (returning || /始まった|再開|きた/.test(normalized)) cues.push("return");
  if (/[ab]パート|後半|アイキャッチ/.test(normalized)) cues.push("part");
  return { offsetSeconds, cues, hasAnchor: />>\s*\d+/.test(normalized), length: normalized.length };
}
