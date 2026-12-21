import { stripHtml } from "src/core/util/strip-html";

/**
 * 掲示板の既定の名前（「名無しさん」「エッヂの名無し」など）かを判定する。
 * トリップ（◆）が付いた名前は個人を示すため、既定の名前とはみなさない。
 * 変更理由: コンパクト表示では左カラムの幅を節約するため、既定の名前だけを省く。
 */
export function isDefaultResName(nameHtml: string): boolean {
  const text = stripHtml(nameHtml);
  return text.includes("名無し") && !text.includes("◆");
}
