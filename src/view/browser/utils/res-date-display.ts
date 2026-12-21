// 掲示板の日付は「YYYY/MM/DD(曜) hh:mm:ss」の形で届くため、先頭の年だけを判定して外す。
const LEADING_YEAR = /^\d{4}\//;

/**
 * レスヘッダに出す、年を省いた日付を返す。
 * 年の判定を外すと、読めない形式の日付まで壊すため、先頭が年の形のときだけ取り除く。
 */
export function toShortResDate(rawDate: string): string {
  return rawDate.replace(LEADING_YEAR, "");
}

// 「YYYY/MM/DD(曜) hh:mm:ss.ff」を日付と時刻に分ける。曜日と小数秒は付いていない掲示板もある。
const DATE_AND_TIME = /^(\d{4}\/\d{1,2}\/\d{1,2}(?:\([^)]*\))?)\s+(\d{1,2}:\d{2}:\d{2})(?:\.\d+)?/;

export interface ResDateParts {
  /** 年・月日と曜日。レスの日付が切り替わる位置の区切りに使う。 */
  date: string;
  /** 小数秒を除いた時刻。 */
  time: string;
}

/**
 * レスの日付を日付と時刻に分ける。読めない形式のときは null を返し、呼び出し側が元の文字列を使う。
 * 変更理由: コンパクト表示では、レスごとに日付を繰り返さず、時刻だけを左カラムに置く。
 */
export function splitResDate(rawDate: string): ResDateParts | null {
  const match = DATE_AND_TIME.exec(rawDate.trim());
  return match ? { date: match[1], time: match[2] } : null;
}
