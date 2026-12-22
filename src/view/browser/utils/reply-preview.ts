import { hasSingleSimpleReplyAnchor, parseReplyAnchorTargets } from "src/core/thread/reply-index";
import { stripHtml } from "src/core/util/strip-html";
import { extractUrlsFromMessage, toViewerImageUrl } from "src/core/util/url-media";
import type { IRes } from "src/service-container";

/** 返信先レスの表示用要約。 */
export interface ReplyPreview {
  num: number;
  /** 右クリックメニューなど、返信先レスそのものを対象にする操作で使う。 */
  res: IRes;
  /** 返信先の本文の要約。先頭のアンカーは省く。本文が画像だけなら空文字になる。 */
  text: string;
  hasImage: boolean;
}

// 要約の先頭に並ぶ、返信先自身のアンカー（範囲指定や複数指定も含む）。
const LEADING_PREVIEW_ANCHORS = /^(?:[>＞]{1,2}\s*\d+(?:\s*[-,]\s*\d+)*\s*)+/u;

// 2行まで表示するため、1行分より長めに切り出す。表示側の行数制限で最終的に省略する。
const PREVIEW_MAX_LENGTH = 200;

/**
 * 単独のアンカーが指す返信先を要約する。
 * 変更理由: Discordの返信表示のように、返信元レスを開かずに文脈を追えるようにする。
 * 返信先がNG対象のときは本文を漏らさないよう要約を作らない。
 */
export function buildReplyPreview(
  res: Pick<IRes, "num" | "message">,
  resMap: ReadonlyMap<number, IRes>,
): ReplyPreview | null {
  // 複数の返信先を片方だけ要約すると本文のアンカーと表示が分かれてしまう。
  if (!hasSingleSimpleReplyAnchor(res.message)) return null;
  const targetNum = parseReplyAnchorTargets(res.message).find((num) => num < res.num);
  if (targetNum === undefined) return null;
  const target = resMap.get(targetNum);
  if (!target || target.ng != null || target.class?.includes("ng")) return null;

  const hasImage = extractUrlsFromMessage(target.message).some(
    (url) => toViewerImageUrl(url) != null,
  );
  const plainText = stripHtml(target.message).replace(/\s+/g, " ").trim();
  // 変更理由: 返信先の番号のすぐ後ろに返信先自身のアンカーが続くと、どちらへの返信か分からなくなる。
  // アンカーだけのレスは要約が空になるため、そのまま残す。
  const text = (plainText.replace(LEADING_PREVIEW_ANCHORS, "") || plainText).slice(
    0,
    PREVIEW_MAX_LENGTH,
  );
  return { num: target.num, res: target, text, hasImage };
}

// デコード後の本文は、アンカーが <a class="anchor">&gt;&gt;1</a> の形で、続けて <br> か空白で本文へつながる。
const LEADING_ANCHOR_LINE =
  /^\s*<a\b[^>]*\bclass="[^"]*\banchor\b[^"]*"[^>]*>\s*(?:&gt;|＞|>){1,2}\s*(\d+)\s*<\/a>[ \u3000]*(?:<br\s*\/?>)?\s*/i;

/**
 * 本文の先頭にある、返信先プレビューと同じ返信先だけを指すアンカーを取り除く。
 * 変更理由: コンパクト表示では返信先を要約の1行で示すため、本文の先頭の「>>1」の行は重複する。
 * 範囲指定や複数指定、プレビューと別のレスへのアンカーは情報が減るため残す。
 * 取り除くと本文が空になるときも、アンカーだけのレスが読めなくなるため残す。
 */
export function stripLeadingReplyAnchor(messageHtml: string, targetNum: number): string {
  const match = LEADING_ANCHOR_LINE.exec(messageHtml);
  if (!match || Number(match[1]) !== targetNum) return messageHtml;
  const rest = messageHtml.slice(match[0].length);
  return stripHtml(rest).trim() === "" ? messageHtml : rest;
}
