import { describe, expect, it } from "vite-plus/test";

import { detectPhraseBursts } from "./phrase-bursts";
import { extractCmPostFeatures } from "./post-features";

function say(offset: number, text: string, authorId?: string) {
  return extractCmPostFeatures(offset, text, authorId ? { authorId } : {});
}

describe("定型文の集中", () => {
  it("異なる3 IDが15秒以内に同じ文を書いた集中を一度だけ数える", () => {
    const posts = [
      say(100, "真ん中で暮らせ", "aaaa0001"),
      say(103, "真ん中でくらせ！", "aaaa0002"),
      say(108, "真ん中で暮らせ", "aaaa0003"),
      say(112, "真ん中で暮らせ", "aaaa0004"),
    ];
    const bursts = detectPhraseBursts(posts);
    expect(bursts).toHaveLength(1);
    expect(bursts[0]).toMatchObject({
      phraseKey: "真ん中で暮らせ",
      firstSeconds: 100,
      authorCount: 4,
      postCount: 4,
      occurrences: 1,
    });
  });

  it("集計窓の境目をまたいでも、15秒以内にそろった3 IDを数え漏らさない", () => {
    // 5秒刻みの窓は [860, 875) と [865, 880) になり、どちらにも3人がそろわない。
    const within = [
      say(863.2, "広告の題名", "aaaa0001"),
      say(872.4, "広告の題名", "aaaa0002"),
      say(876.1, "広告の題名", "aaaa0003"),
    ];
    const bursts = detectPhraseBursts(within);
    expect(bursts).toHaveLength(1);
    expect(bursts[0]).toMatchObject({ firstSeconds: 863.2, authorCount: 3, postCount: 3 });
    const beyond = [...within.slice(0, 2), say(878.3, "広告の題名", "aaaa0003")];
    expect(detectPhraseBursts(beyond)).toEqual([]);
  });

  it("同じIDの連投やIDが不明な投稿で人数を水増ししない", () => {
    const posts = [
      say(100, "連投", "same0001"),
      say(101, "連投", "same0001"),
      say(102, "連投", "same0001"),
      say(103, "連投", "other001"),
      say(104, "連投"),
      say(105, "連投"),
    ];
    expect(detectPhraseBursts(posts)).toEqual([]);
  });

  it("離れた時刻の同じ文は別の集中として数え、回数を記録する", () => {
    const at = (base: number) =>
      ["a", "b", "c"].map((id, index) => say(base + index, "OPすき", `${id}aaa0001`));
    const bursts = detectPhraseBursts([...at(60), ...at(1500)]);
    expect(bursts.map((burst) => burst.firstSeconds)).toEqual([60, 1500]);
    expect(bursts.every((burst) => burst.occurrences === 2)).toBe(true);
    expect(bursts[0].cues).toEqual(["music", "opening"]);
  });
});
