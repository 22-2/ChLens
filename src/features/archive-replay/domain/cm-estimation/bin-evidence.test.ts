import { describe, expect, it } from "vite-plus/test";

import { DEFAULT_CM_EVIDENCE_PARAMS, scoreCmEvidence } from "./bin-evidence";
import { binCmPosts } from "./binning";
import { detectCmCoverage } from "./coverage";
import { detectPhraseBursts } from "./phrase-bursts";
import { extractCmPostFeatures } from "./post-features";
import { scoreCmBins } from "./scoring";
import { DEFAULT_CM_CANDIDATE_PARAMS } from "./segment-candidates";
import { detectCmSurges } from "./surge";
import type { CmPostFeatures } from "./types";

function say(offset: number, text: string, authorId?: string) {
  return extractCmPostFeatures(offset, text, authorId ? { authorId } : {});
}

/** 1秒あたり perSecond 件の雑談。IDは毎回変える。 */
function chatter(from: number, to: number, perSecond = 1) {
  const posts: CmPostFeatures[] = [];
  for (let second = from; second < to; second++) {
    for (let index = 0; index < perSecond; index++) {
      posts.push(say(second + index / perSecond, `雑談${second}`, `chat${second}x${index}`));
    }
  }
  return posts;
}

function evidenceOf(posts: CmPostFeatures[], duration: number) {
  const coverage = detectCmCoverage(posts, duration);
  const bins = scoreCmBins(binCmPosts(posts, duration, 5, coverage), 120);
  return scoreCmEvidence({
    bins,
    binSeconds: 5,
    surges: detectCmSurges(posts, duration),
    bursts: detectPhraseBursts(posts),
    posts,
  });
}

describe("5秒ごとの根拠", () => {
  it("CM入りの発言は人数で加点し、同じIDの連投は一人分にする", () => {
    const many = evidenceOf(
      [
        ...chatter(0, 300),
        say(100, "CM入った", "user0001"),
        say(101, "CM入った", "user0002"),
        say(102, "CM", "user0003"),
      ],
      300,
    );
    const single = evidenceOf(
      [
        ...chatter(0, 300),
        ...[100, 101, 102, 103].map((offset) => say(offset, "CM入った", "same0001")),
      ],
      300,
    );
    expect(many[20].enter).toBeGreaterThan(single[20].enter);
    expect(single[20].evidence).toContainEqual({ scale: "enter", kind: "enter-cue", weight: 1 });
  });

  it("CMがないという発言は前後のCM中の得点を下げる", () => {
    const evidence = evidenceOf(
      [...chatter(0, 300), say(150, "普段はここでCMなのに", "user0001")],
      300,
    );
    expect(evidence[30].commercial).toBeLessThan(0);
    expect(evidence[30].evidence.some((item) => item.kind === "absent")).toBe(true);
  });

  it("CMの内容への言及はCM入りの根拠にせず、「CM開け」は明けの根拠にする", () => {
    const evidence = evidenceOf(
      [
        ...chatter(0, 300),
        say(100, "CMで聞いたセリフ多いな", "user0001"),
        say(200, "CM開けた", "user0002"),
      ],
      300,
    );
    expect(evidence[20].enter).toBe(0);
    expect(evidence[40].enter).toBe(0);
    expect(evidence[40].evidence).toContainEqual({ scale: "exit", kind: "return-cue", weight: 1 });
  });

  it("OPの始まりから約90秒後の落ち込みだけを、OPの終わりとしてCM入りに加点する", () => {
    const opening = ["a", "b", "c"].map((id, index) => say(60 + index, "OPすき", `${id}op00001`));
    const kindsAt = (dropAt: number, reactions: CmPostFeatures[]) =>
      evidenceOf(
        [
          ...chatter(0, dropAt, 2),
          ...reactions,
          ...chatter(dropAt, dropAt + 60).filter((_, index) => index % 4 === 0),
          ...chatter(dropAt + 60, 500, 2),
        ],
        500,
      ).flatMap((bin) => bin.evidence.filter((item) => item.kind === "opening-end"));
    expect(kindsAt(150, opening)).toEqual([{ scale: "enter", kind: "opening-end", weight: 0.5 }]);
    // 曲の途中や、終わってしばらく後の落ち込みは、OPの終わりとみなさない。
    expect(kindsAt(100, opening)).toEqual([]);
    expect(kindsAt(260, opening)).toEqual([]);
    // 1人の反応では、OPが流れたと決めない。
    expect(kindsAt(150, opening.slice(0, 1))).toEqual([]);
  });

  it("EDへの反応の集中を、最初の反応の位置で1回だけCM明けに加点する", () => {
    const starts = evidenceOf(
      [
        ...chatter(0, 400),
        ...["a", "b", "c", "d"].map((id, index) => say(202 + index * 3, "EDすき", `${id}ed00001`)),
        ...["e", "f", "g"].map((id, index) => say(240 + index, "神ED", `${id}ed00001`)),
        say(320, "EDすき", "late0001"),
      ],
      400,
    ).filter((bin) => bin.evidence.some((item) => item.kind === "ending-start"));
    expect(starts.map((bin) => bin.startSeconds)).toEqual([200]);
  });

  it("OP・EDへの反応の集中を本編として保護する", () => {
    const evidence = evidenceOf(
      [
        ...chatter(0, 300),
        ...["a", "b", "c", "d"].map((id, index) => say(60 + index, "OPすき", `${id}op00001`)),
      ],
      300,
    );
    expect(evidence[12].program).toBeGreaterThan(0);
    expect(evidence[12].evidence.some((item) => item.kind === "music-burst")).toBe(true);
  });

  it("「神ED」1件だけでは本編の保護を確定しない", () => {
    const evidence = evidenceOf([...chatter(0, 300), say(60, "神ED", "user0001")], 300);
    expect(evidence[12].program).toBe(0);
  });

  it("直後に勢いが落ちる集中を広告への反応、勢いが続く集中を台詞の復唱とみなす", () => {
    const ad = evidenceOf(
      [
        ...chatter(0, 100, 2),
        ...["a", "b", "c"].map((id, index) => say(100 + index, "柔軟剤", `${id}ad000001`)),
        ...chatter(130, 160, 1).filter((_, index) => index % 4 === 0),
        ...chatter(160, 400, 2),
      ],
      400,
    );
    expect(ad[20].evidence.some((item) => item.kind === "ad-reaction")).toBe(true);
    const line = evidenceOf(
      [
        ...chatter(0, 400, 2),
        ...["a", "b", "c"].map((id, index) => say(100 + index, "名台詞", `${id}line0001`)),
      ],
      400,
    );
    expect(line[20].evidence.some((item) => item.kind === "line-repeat")).toBe(true);
  });

  it("落ち込んだ後の数件の増減に引きずられず、勢いが落ちた窓をCM入りの位置にする", () => {
    // 100秒で落ち込む。前後の件数の比だけを見ると、谷の底の120秒が最も小さくなる。
    const quiet = [1, 3, 1, 2, 1, 2, 1, 0, 0, 1, 2, 1];
    const counts = [...Array.from<number>({ length: 20 }).fill(7), ...quiet];
    const posts = [...counts, ...Array.from<number>({ length: 28 }).fill(7)].flatMap((count, bin) =>
      Array.from({ length: count }, (_, index) =>
        say(bin * 5 + (index * 5) / count, `雑談${bin}の${index}`, `bin${bin}x${index}`),
      ),
    );
    const drops = evidenceOf(posts, 300).flatMap((bin) =>
      bin.evidence.some((item) => item.kind === "drop-edge") ? [bin.startSeconds] : [],
    );
    expect(drops).toEqual([100]);
  });

  it("アイキャッチの直後に勢いが落ちれば入り、上がれば明けだけの根拠にする", () => {
    const eyecatchOf = (before: number, after: number) =>
      evidenceOf(
        [
          ...chatter(0, 160, before),
          say(150, "アイキャッチ", "user0001"),
          ...chatter(160, 400, after),
        ],
        400,
      )[30].evidence.filter((item) => item.kind === "eyecatch");
    expect(eyecatchOf(3, 1)).toEqual([{ scale: "enter", kind: "eyecatch", weight: 1 }]);
    expect(eyecatchOf(1, 3)).toEqual([{ scale: "exit", kind: "eyecatch", weight: 1 }]);
    // 勢いが変わらなければどちらとも決められないため、両方へ弱く加点する。
    expect(eyecatchOf(2, 2).map((item) => [item.scale, item.weight])).toEqual([
      ["enter", 0.5],
      ["exit", 0.5],
    ]);
  });

  it("後半の開始は明けの根拠にし、パートへの感想は単独で境界にならない重みに留める", () => {
    const evidenceFor = (text: string) =>
      evidenceOf([...chatter(0, 300, 2), say(150, text, "user0001")], 300)[30];
    expect(evidenceFor("Bパート始まった").evidence).toContainEqual({
      scale: "exit",
      kind: "part-start",
      weight: 1,
    });
    expect(evidenceFor("Bパート始まった").enter).toBe(0);
    const remark = evidenceFor("Aパート長かった");
    expect(remark.evidence.every((item) => item.kind === "part")).toBe(true);
    // 勢いの変化と重なっても、境界の下限を超えさせる決め手にしない。
    const limit =
      DEFAULT_CM_CANDIDATE_PARAMS.boundaryThreshold - DEFAULT_CM_EVIDENCE_PARAMS.dropEdge;
    expect(remark.enter).toBeLessThan(limit);
    expect(remark.exit).toBeLessThan(limit);
  });

  it("過去回で確認した文は広告・本編の根拠として使う", () => {
    const posts = [
      ...chatter(0, 300),
      ...["a", "b", "c"].map((id, index) =>
        say(100 + index, "バンドスナッチすき", `${id}ad000001`),
      ),
      ...["a", "b", "c"].map((id, index) => say(200 + index, "EDすき", `${id}ed000001`)),
    ];
    const coverage = detectCmCoverage(posts, 300);
    const evidence = scoreCmEvidence({
      bins: scoreCmBins(binCmPosts(posts, 300, 5, coverage), 120),
      binSeconds: 5,
      surges: [],
      bursts: detectPhraseBursts(posts),
      posts,
      knowledge: {
        adPhrases: new Set(["バンドスナッチすき"]),
        adOpenings: new Map(),
        programPhrases: new Set(["edすき"]),
      },
    });
    expect(evidence[20].evidence.some((item) => item.kind === "known-ad-phrase")).toBe(true);
    expect(evidence[40].evidence.some((item) => item.kind === "known-program-phrase")).toBe(true);
  });

  it("CMの始まりで出ると確認した文は1人でも入りの根拠にし、遅れの分だけ手前へ置く", () => {
    const posts = [
      ...chatter(0, 600),
      ...["a", "b", "c"].map((id, index) => say(60 + index, "OPすき", `${id}op000001`)),
      // OPの曲の間の書き込みは、広告ではなく曲への反応なので使わない。
      ...["a", "b", "c"].map((id, index) => say(90 + index, "広告の題名", `${id}ad000001`)),
      say(412, "広告の題名", "aad000001"),
      // 続けて書かれた分は同じCMへの反応なので、入りを増やさない。
      say(430, "広告の題名", "bad000001"),
      say(500, "途中の広告", "aad000001"),
    ];
    const coverage = detectCmCoverage(posts, 600);
    const evidence = scoreCmEvidence({
      bins: scoreCmBins(binCmPosts(posts, 600, 5, coverage), 120),
      binSeconds: 5,
      surges: [],
      bursts: detectPhraseBursts(posts),
      posts,
      knowledge: {
        adPhrases: new Set(["広告の題名", "途中の広告"]),
        adOpenings: new Map([["広告の題名", 10]]),
        programPhrases: new Set(),
      },
    });
    const found = evidence.flatMap((bin) =>
      bin.evidence
        .filter((item) => item.kind === "known-ad-phrase")
        .map((item) => ({ at: bin.startSeconds, scale: item.scale })),
    );
    expect(found).toEqual([{ at: 400, scale: "enter" }]);
  });
});
