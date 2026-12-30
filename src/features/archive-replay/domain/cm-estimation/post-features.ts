import type { CmCue, CmPostFeatures } from "./types";

export interface CmPostSource {
  /** 投稿者ID。放送回内の人数集計だけに使い、書き出しには含めない。 */
  authorId?: string;
  /** 取得元の系列（スレッドや局）。系列ごとの観測範囲を分けるために使う。 */
  series?: string;
}

const URL_PATTERN = /(?:https?|ttps?):\/\/\S+/g;
// 「180cm」のような長さの単位や英単語の一部をCMの話題と誤認しないよう、前後の英数字を除外する。
const CM_PATTERN = /(?<![a-z]|[0-9.]\s?)cm(?![a-z])/;
const RETURN_PATTERN = /cm\s*(?:明け|あけ|終了|終わ|おわ|爆速|短|みじか|の?(?:後|あと)に)/;
// 「CM入れないで」「普段はここでCMなのに」「あれCMは？」は、CMが流れていない場面の発言。
const ABSENT_PATTERN =
  /cm\s*(?:が|は|も)?\s*(?:ない|無い|なし|無し|ねえ|ねー|こない|来ない|入らない|はいらない|入れない|いれない|いらない)|cm\s*(?:な|だった)のに|cm\s*(?:は|まだ)\s*[?？]|(?:あれ|あれっ|え)\s*cm\s*は/;
// 「CMみたい」「CMかよ」は本編の演出への比喩で、CMの開始根拠にならない。
const FIGURATIVE_PATTERN =
  /cm\s*(?:みたい|っぽ|ぽい|かよ|かと思|風|ふう)|(?:の|な)\s*cm\s*(?:か|だ|じゃん)/;
// 「CMで聞いた」「そのままCM入りそう」は本編中にも出るため、CMに入った手がかりにしない。
// 「CMの間にトイレ」はCM入りで書かれるので、番組への注文の形だけを除く。
const MENTION_PATTERN =
  /cm\s*(?:で\s*(?:聞|きい|見た|みた|見る|みる|流れ|知っ)|要素|(?:も|が)?\s*あったのに|に?\s*(?:入り|はいり|行き|いき)そう|の?間に.*(?:とけ|といて|ておけ|ておいて))/;
// 「明け」の誤変換。意味は明けと同じだが、基準版の出力を変えないよう return とは分ける。
const REOPEN_PATTERN = /cm\s*(?:開け|空け)/;
const DURING_PATTERN = /cm\s*(?:長|なが|多|おお|中|ばっか|ばかり|連続)/;
const songPattern = (name: string) =>
  new RegExp(
    `(?<![a-z])${name}(?![a-z])\\s*(?:すき|好き|いい|良い|神|最高|きた|来た|はじま)|(?:神|良|いい)\\s*${name}(?![a-z])`,
  );
const MUSIC_PATTERN = new RegExp(`${songPattern("(?:op|ed)").source}|踊って|おどって`);
// 曲の始まりに集中する反応。CMはOPの後とEDの前に入りやすいため、どちらの曲かを分ける。
const OPENING_PATTERN = songPattern("op");
const ENDING_PATTERN = songPattern("ed");
const EYECATCH_PATTERN = /アイキャッチ/;
// 「Bパートきたら起こして」のような仮定は、まだ始まっていない場面の発言。
const PART_START_PATTERN =
  /(?:bパート|後半)\s*(?:が|も|の)?\s*(?:始まる|はじまる|開始|スタート|突入|(?:始まった|はじまった|きた|来た|キタ)(?!ら))/;
// 「後半戦が楽しみ」「後半面白くなってきた」は場面の境目と関係なく出るため、「後半」だけでは拾わない。
const PART_PATTERN = /[ab]パート/;
// 動詞としての「提供する」はスポンサー表示への反応と区別する。
const SPONSOR_PATTERN = /提供(?!\s*(?:する|した|して|しろ|しよう|され))/;
// 「飽きた」「生きた」の語尾を拾わないよう、短い単独の反応だけを再開の手がかりにする。
const RESUME_PATTERN = /^(?:きた|キタ|来た|始まった|はじまった|再開)[ぁ-んァ-ンー!！w]*$/;
const THREAD_MIGRATION_PATTERN = /次スレ|前スレ|スレ立て|>>1\s*乙|^乙$/;

/** 原文の向き（入り・中・明け・不在）を先に判定し、類似発言用の正規化とは分けて扱う。 */
export function classifyCmCues(text: string): CmCue[] {
  const normalized = text.normalize("NFKC").toLowerCase().replace(URL_PATTERN, " ").trim();
  const cues: CmCue[] = [];
  if (CM_PATTERN.test(normalized)) cues.push(classifyCmMention(normalized));
  if (MUSIC_PATTERN.test(normalized)) cues.push("music");
  if (OPENING_PATTERN.test(normalized)) cues.push("opening");
  if (ENDING_PATTERN.test(normalized)) cues.push("ending");
  const partCue = classifyPartMention(normalized);
  if (partCue) cues.push(partCue);
  if (SPONSOR_PATTERN.test(normalized)) cues.push("sponsor");
  if (!cues.includes("return") && RESUME_PATTERN.test(normalized)) cues.push("resume");
  return cues;
}

function classifyPartMention(normalized: string): CmCue | undefined {
  if (EYECATCH_PATTERN.test(normalized)) return "eyecatch";
  if (PART_START_PATTERN.test(normalized)) return "part-start";
  return PART_PATTERN.test(normalized) ? "part" : undefined;
}

function classifyCmMention(normalized: string): CmCue {
  if (RETURN_PATTERN.test(normalized)) return "return";
  if (ABSENT_PATTERN.test(normalized)) return "absent";
  if (FIGURATIVE_PATTERN.test(normalized)) return "figurative";
  if (REOPEN_PATTERN.test(normalized)) return "reopen";
  if (MENTION_PATTERN.test(normalized)) return "mention";
  if (DURING_PATTERN.test(normalized)) return "during";
  return "cm";
}

/**
 * 同じ文を複数IDが投稿した集中を数えるためのキー。
 * 表記揺れを限定して吸収し、スレ移行の挨拶・URL・画像だけの投稿は集計から外す。
 */
export function toPhraseKey(text: string): string | undefined {
  const withoutUrls = text.normalize("NFKC").toLowerCase().replace(URL_PATTERN, " ");
  if (THREAD_MIGRATION_PATTERN.test(withoutUrls)) return undefined;
  if (/>>\s*\d+/.test(withoutUrls)) return undefined;
  const key = withoutUrls
    .replace(/[\s\p{P}\p{S}\p{Extended_Pictographic}]/gu, "")
    .replace(/くらせ/g, "暮らせ")
    // 「かわいいいいい」「草草草」のような繰り返しを2文字までにそろえる。
    .replace(/(.)\1{2,}/gu, "$1$1");
  return key.length >= 2 ? key : undefined;
}

export function extractCmPostFeatures(
  offsetSeconds: number,
  text: string,
  source: CmPostSource = {},
): CmPostFeatures {
  const normalized = text.normalize("NFKC").toLowerCase();
  const phraseKey = toPhraseKey(text);
  const authorId = normalizeAuthorId(source.authorId);
  return {
    offsetSeconds,
    cues: classifyCmCues(text),
    hasAnchor: />>\s*\d+/.test(normalized),
    length: normalized.length,
    ...(authorId ? { authorId } : {}),
    ...(source.series ? { series: source.series } : {}),
    ...(phraseKey ? { phraseKey } : {}),
  };
}

/** 「???」や空のIDは別人か同一人物か判別できないため、人数集計に使わない。 */
function normalizeAuthorId(value: string | undefined): string | undefined {
  const id = value?.trim().replace(/^id:/i, "");
  if (!id || id.includes("?") || id.length < 4) return undefined;
  return id;
}

/**
 * 書き出し用に、投稿者ID・類似発言のキー・取得元を放送回内でだけ有効な連番へ置き換える。
 * 本文や実際のID・URLは残さず、「同じ人」「同じ文」「同じスレ」という関係だけを保つ。
 * 推定は値の一致だけを見るため、書き出したデータを推定に渡すと画面と同じ結果を再現できる。
 * 連番は回ごとに振り直すため、過去回との照合には使えない。
 */
export function anonymizeCmPostFeatures(posts: readonly CmPostFeatures[]): CmPostFeatures[] {
  const authors = createIndexer("a");
  const phrases = createIndexer("p");
  const series = createIndexer("s");
  return posts.map(({ authorId, phraseKey, series: source, ...rest }) => ({
    ...rest,
    ...(authorId ? { authorId: authors(authorId) } : {}),
    ...(phraseKey ? { phraseKey: phrases(phraseKey) } : {}),
    ...(source ? { series: series(source) } : {}),
  }));
}

function createIndexer(prefix: string): (value: string) => string {
  const indexes = new Map<string, string>();
  return (value) => {
    const existing = indexes.get(value);
    if (existing) return existing;
    const next = `${prefix}${indexes.size}`;
    indexes.set(value, next);
    return next;
  };
}
