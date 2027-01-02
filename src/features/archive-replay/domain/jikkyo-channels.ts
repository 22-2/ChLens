export interface JikkyoChannel {
  id: string;
  name: string;
  /** しょぼいカレンダーのChID。対応する局を確かめられなかったものは持たない。 */
  syoboiId?: number;
  /** スレ名に使われる局の書き方。BSの局名は地上波の局名を含むため、BSの局を先に調べる。 */
  titlePattern?: RegExp;
}

/** ニコニコ実況の過去ログがある放送局。idは過去ログAPIの実況チャンネルID。 */
export const JIKKYO_CHANNELS: readonly JikkyoChannel[] = [
  { id: "jk1", syoboiId: 1, name: "NHK総合", titlePattern: /NHK総合/ },
  { id: "jk2", syoboiId: 2, name: "NHK Eテレ", titlePattern: /Eテレ/ },
  { id: "jk4", syoboiId: 4, name: "日本テレビ", titlePattern: /日テレ|日本テレビ|NTV/ },
  { id: "jk5", syoboiId: 6, name: "テレビ朝日", titlePattern: /テレ朝|テレビ朝日|【EX】/ },
  { id: "jk6", syoboiId: 5, name: "TBSテレビ", titlePattern: /TBS/ },
  { id: "jk7", syoboiId: 7, name: "テレビ東京", titlePattern: /テレ東|テレビ東京|【TX】/ },
  { id: "jk8", syoboiId: 3, name: "フジテレビ", titlePattern: /フジテレビ|【CX】|【フジ】/ },
  { id: "jk9", syoboiId: 19, name: "TOKYO MX", titlePattern: /(?:^|[^A-Z])MX(?:[^A-Z]|$)/ },
  { id: "jk10", syoboiId: 14, name: "テレ玉", titlePattern: /テレ玉/ },
  { id: "jk11", syoboiId: 8, name: "tvk", titlePattern: /TVK/ },
  { id: "jk12", syoboiId: 13, name: "チバテレビ", titlePattern: /チバテレ/ },
  { id: "jk13", syoboiId: 58, name: "サンテレビ", titlePattern: /サンテレビ/ },
  { id: "jk14", syoboiId: 66, name: "KBS京都", titlePattern: /KBS/ },
  { id: "jk101", name: "NHK BS", titlePattern: /NHK ?BS/ },
  { id: "jk141", syoboiId: 71, name: "BS日テレ", titlePattern: /BS日テレ/ },
  { id: "jk151", syoboiId: 18, name: "BS朝日", titlePattern: /BS朝日/ },
  { id: "jk161", syoboiId: 16, name: "BS-TBS", titlePattern: /BS-?TBS/ },
  { id: "jk171", syoboiId: 15, name: "BSテレ東", titlePattern: /BSテレ東/ },
  { id: "jk181", syoboiId: 17, name: "BSフジ", titlePattern: /BSフジ/ },
  { id: "jk191", syoboiId: 204, name: "WOWOW PRIME" },
  { id: "jk211", syoboiId: 128, name: "BS11", titlePattern: /BS11/ },
  { id: "jk222", syoboiId: 129, name: "BS12 トゥエルビ", titlePattern: /BS12/ },
  { id: "jk236", syoboiId: 197, name: "BSアニマックス", titlePattern: /アニマックス/ },
  { id: "jk333", syoboiId: 20, name: "AT-X", titlePattern: /AT-X/ },
];

const BS_FIRST = [
  ...JIKKYO_CHANNELS.filter(({ name }) => name.includes("BS") && name !== "TBSテレビ"),
  ...JIKKYO_CHANNELS.filter(({ name }) => !name.includes("BS") || name === "TBSテレビ"),
];

/** スレ名から放送局を推測する。分からないとき、スレによって違うときは選ばない。 */
export function guessJikkyoChannel(titles: readonly string[]): string | null {
  const ids = new Set(
    titles.flatMap((title) => {
      const normalized = title.normalize("NFKC").toUpperCase();
      return BS_FIRST.find(({ titlePattern }) => titlePattern?.test(normalized))?.id ?? [];
    }),
  );
  return ids.size === 1 ? [...ids][0] : null;
}
