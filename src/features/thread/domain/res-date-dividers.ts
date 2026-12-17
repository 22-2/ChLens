import { splitResDate } from "src/view/browser/utils/res-date-display";

interface DatedRes {
  num: number;
  date?: string;
  other?: string;
}

/**
 * 日付が切り替わる位置の、レス番号と日付の対応を返す。
 * 変更理由: コンパクト表示ではレスごとの日付を省いて時刻だけを出すため、日付は区切り行で示す。
 * 先頭のレスにも区切りを付け、表示を開いた時点でどの日のレスか分かるようにする。
 * 日付が読めない形式のレスは区切りを付けず、前の日付を引き継ぐ。
 */
export function buildResDateDividers(responses: readonly DatedRes[]): Map<number, string> {
  const dividers = new Map<number, string>();
  let previousDate: string | null = null;
  for (const res of responses) {
    const parts = splitResDate(res.date ?? res.other ?? "");
    if (!parts || parts.date === previousDate) continue;
    dividers.set(res.num, parts.date);
    previousDate = parts.date;
  }
  return dividers;
}
