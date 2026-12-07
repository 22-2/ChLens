// 掲示板の日付は「YYYY/MM/DD(曜) hh:mm:ss」の形で届くため、先頭の年だけを判定して外す。
const LEADING_YEAR = /^\d{4}\//;

/**
 * レスヘッダに出す、年を省いた日付を返す。
 * 年の判定を外すと、読めない形式の日付まで壊すため、先頭が年の形のときだけ取り除く。
 */
export function toShortResDate(rawDate: string): string {
  return rawDate.replace(LEADING_YEAR, "");
}
