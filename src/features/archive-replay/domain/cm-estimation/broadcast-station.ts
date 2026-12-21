/**
 * スレタイから放送局を判定する。
 * 同じ番組でも局ごとに広告と放送時刻のずれが違うため、CM推定は局ごとに分けて行う。
 * 判定できない場合は undefined を返し、推測で局を割り当てない。
 */
export function detectBroadcastStation(title: string): string | undefined {
  const normalized = title.normalize("NFKC").toUpperCase();
  for (const [station, pattern] of STATION_PATTERNS) {
    if (pattern.test(normalized)) return station;
  }
  return undefined;
}

// 英字の局名は他の語の一部（「TBS」を含む「BS-TBS」など）と取り違えないよう、
// 前後に英数字がないことを確かめ、より具体的な局名から先に照合する。
const ascii = (source: string) => new RegExp(`(?<![A-Z0-9])(?:${source})(?![A-Z0-9])`);

const STATION_PATTERNS: readonly (readonly [string, RegExp])[] = [
  ["NHK BS", /NHK\s*BS|BSプレミアム|(?<![A-Z0-9])BSP(?:4K)?(?![A-Z0-9])/],
  ["BS11", ascii("BS\\s*-?\\s*11|BS11イレブン")],
  ["BS日テレ", /BS\s*-?\s*日テレ|BS\s*-?\s*日本テレビ/],
  ["BSフジ", /BS\s*-?\s*フジ/],
  ["BS-TBS", ascii("BS\\s*-?\\s*TBS")],
  ["BS朝日", /BS\s*-?\s*朝日/],
  ["BSテレ東", /BS\s*-?\s*テレ(?:ビ)?東(?:京)?/],
  ["BS松竹東急", /BS\s*-?\s*松竹東急/],
  ["AT-X", ascii("AT\\s*-?\\s*X")],
  ["MX", /TOKYO\s*MX|東京MX|(?<![A-Z0-9])MX(?:テレビ|2)?(?![A-Z0-9])/],
  ["Eテレ", /Eテレ|(?<![A-Z0-9])ETV(?![A-Z0-9])/],
  ["NHK総合", /NHK/],
  ["CX", /フジテレビ|(?<![A-Z0-9])CX(?![A-Z0-9])/],
  ["NTV", /日本テレビ|日テレ|(?<![A-Z0-9])NTV(?![A-Z0-9])/],
  ["TBS", ascii("TBS")],
  ["EX", /テレビ朝日|テレ朝|(?<![A-Z0-9])EX(?![A-Z0-9])/],
  ["TX", /テレビ東京|テレ東|(?<![A-Z0-9])TX(?![A-Z0-9])/],
  ["ABEMA", ascii("ABEMA")],
  ["MBS", ascii("MBS")],
  ["ABC", ascii("ABC")],
  ["KTV", /関西テレビ|カンテレ|(?<![A-Z0-9])KTV(?![A-Z0-9])/],
  ["YTV", /読売テレビ|(?<![A-Z0-9])YTV(?![A-Z0-9])/],
  ["CBC", ascii("CBC")],
  ["TVA", /テレビ愛知|(?<![A-Z0-9])TVA(?![A-Z0-9])/],
];
