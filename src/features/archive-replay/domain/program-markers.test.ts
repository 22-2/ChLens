import { describe, expect, it } from "vite-plus/test";

import { guessJikkyoChannel } from "./jikkyo-channels";
import {
  detectProgramMarkers,
  parseProgramMarkerSymbol,
  type ProgramMarkerPost,
  type ProgramMarkerSymbol,
  toReplayProgramMarkers,
} from "./program-markers";

/** 指定した秒から1秒おきに、別々の人が同じ記号を書く。 */
const burst = (symbol: ProgramMarkerSymbol, seconds: number, people: number): ProgramMarkerPost[] =>
  Array.from({ length: people }, (_, index) => ({
    symbol,
    at: (seconds + index) * 1_000,
    person: index,
  }));
const summarize = (posts: readonly ProgramMarkerPost[]) =>
  detectProgramMarkers(posts).map(({ symbol, at, people }) => [symbol, at / 1_000, people]);

describe("番組の区切りの記号", () => {
  it.each([
    ["A", "A"],
    ["Ｂ", "B"],
    ["b", "B"],
    ["Bパート", "B"],
    ["Ｂﾊﾟｰﾄ！", "B"],
    ["ＯＰ", "OP"],
    [" ED ", "ED"],
  ])("「%s」を%sと読む", (text, symbol) => {
    expect(parseProgramMarkerSymbol(text)).toBe(symbol);
  });

  it.each(["Aもう終わり？", "まだAだった", "BS", "AB", "OPいいね", "あ", ""])(
    "記号だけではない「%s」を読まない",
    (text) => {
      expect(parseProgramMarkerSymbol(text)).toBeNull();
    },
  );
});

describe("番組の区切りの検出", () => {
  it("複数人が続けて書いた記号の、最初の時刻を時刻順に返す", () => {
    expect(
      summarize([...burst("B", 770, 4), ...burst("OP", 34, 5), ...burst("A", 135, 3)]),
    ).toEqual([
      ["OP", 34, 5],
      ["A", 135, 3],
      ["B", 770, 4],
    ]);
  });

  it("1人だけの書き込みと、同じ人の連投を区切りにしない", () => {
    const repeated = burst("B", 900, 3).map((post) => ({ ...post, person: 1 }));
    expect(summarize([...burst("A", 100, 1), ...repeated])).toEqual([]);
  });

  it("離れた書き込みをつなげず、大きな固まりの後の書き遅れを除く", () => {
    expect(summarize([...burst("B", 1_005, 20), ...burst("B", 1_058, 2)])).toEqual([
      ["B", 1_005, 20],
    ]);
  });

  it("同じ記号の大きな固まりが複数あれば、選ばずに全て返す", () => {
    expect(summarize([...burst("B", 652, 9), ...burst("B", 1_468, 20)])).toEqual([
      ["B", 652, 9],
      ["B", 1_468, 20],
    ]);
  });

  it("OPはAパートの前5分以内で最も多いものだけを使う", () => {
    const posts = [...burst("OP", 90, 2), ...burst("OP", 115, 9), ...burst("OP", 538, 9)];
    expect(summarize([...posts, ...burst("A", 297, 8)])).toEqual([
      ["OP", 115, 9],
      ["A", 297, 8],
    ]);
    expect(summarize(posts)).toEqual([]);
  });

  it("読み込んだ範囲の外にある目印を除き、再生位置に直す", () => {
    const markers = detectProgramMarkers([...burst("A", 100, 2), ...burst("B", 900, 2)]);
    expect(
      toReplayProgramMarkers(markers, { startAt: 200_000, durationSeconds: 1_800 }),
    ).toMatchObject([{ symbol: "B", seconds: 700 }]);
  });
});

describe("スレ名からの放送局の推測", () => {
  it.each([
    ["【CX】架空アニメ★2", "jk8"],
    ["架空アニメ BS-TBS", "jk161"],
    ["【TBS】架空ドラマ", "jk6"],
    ["架空アニメ（ＭＸ）★11", "jk9"],
    ["BS日テレ 架空アニメ", "jk141"],
  ])("「%s」を%sと推測する", (title, id) => {
    expect(guessJikkyoChannel([title])).toBe(id);
  });

  it("局名がないとき、スレによって局が違うときは推測しない", () => {
    expect(guessJikkyoChannel(["架空アニメ MIXED"])).toBeNull();
    expect(guessJikkyoChannel(["架空アニメ MX", "架空アニメ BS11"])).toBeNull();
    expect(guessJikkyoChannel(["【CX】架空アニメ", "架空アニメ★2"])).toBe("jk8");
  });
});
