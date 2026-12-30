import { describe, expect, it } from "vite-plus/test";

import { isCmProposalCandidate } from "../cm-proposal";
import type { CmBinEvidence, CmEvidenceItem } from "./bin-evidence";
import type { CmCoverage } from "./coverage";
import { estimateCmSegmentsWithEvidence } from "./estimate-with-evidence";
import { anonymizeCmPostFeatures, extractCmPostFeatures } from "./post-features";
import { type CmCandidate, generateCmCandidates } from "./segment-candidates";
import type { CmPostFeatures, CmSegment } from "./types";

let serial = 0;
function say(offset: number, text: string, authorId = `anon${serial++}x`) {
  return extractCmPostFeatures(offset, text, { authorId });
}

/** from〜to 秒に、1秒あたり rate 件の雑談を流す。毎回異なるIDにする。 */
function chatter(from: number, to: number, rate: number): CmPostFeatures[] {
  const posts: CmPostFeatures[] = [];
  const step = 1 / rate;
  for (let offset = from; offset < to; offset += step) posts.push(say(offset, `雑談${offset}`));
  return posts;
}

function crowd(at: number, text: string, people = 4): CmPostFeatures[] {
  return Array.from({ length: people }, (_, index) => say(at + index, text));
}

function proposals(segments: readonly CmSegment[]) {
  return segments.filter((segment) => isCmProposalCandidate(segment, 0.5));
}

describe("根拠に基づくCM区間の推定", () => {
  it("一定の勢いの中の「身長180cm」「飽きた」やCM不在の発言では自動提案しない", () => {
    const posts = [
      ...chatter(0, 900, 2),
      ...crowd(200, "身長180cm"),
      ...crowd(300, "飽きた"),
      ...crowd(500, "今回CMないの？"),
      ...crowd(520, "普段はここでCMなのに"),
    ];
    expect(proposals(estimateCmSegmentsWithEvidence(posts, 900))).toEqual([]);
  });

  it("CM入りから本編復帰の急増までを提案する", () => {
    const posts = [
      ...chatter(0, 300, 2),
      ...crowd(300, "CM入った", 3),
      ...chatter(305, 390, 0.3),
      ...Array.from({ length: 15 }, (_, index) => say(390 + index / 5, "おい見ろよ")),
      ...chatter(393, 900, 2),
    ];
    const found = proposals(estimateCmSegmentsWithEvidence(posts, 900));
    expect(found).toHaveLength(1);
    expect(found[0].startSeconds).toBeGreaterThanOrEqual(280);
    expect(found[0].startSeconds).toBeLessThanOrEqual(300);
    expect(found[0].endSeconds).toBeGreaterThanOrEqual(380);
    expect(found[0].endSeconds).toBeLessThanOrEqual(395);
    expect(found[0].reasons).toEqual(expect.arrayContaining(["start:enter-cue", "end:surge"]));
  });

  it("同じ長文がOPと中盤に出ても、OPを保護して中盤だけを候補にする", () => {
    const phrase = "失敗しないメンヘラの育て方平手友梨奈";
    const posts = [
      ...chatter(0, 1500, 2).filter(
        (post) => !(post.offsetSeconds >= 765 && post.offsetSeconds < 825),
      ),
      // OP: 定型文と同時に「OPすき」が集中し、勢いは落ちない。
      ...crowd(60, phrase),
      ...crowd(62, "OPすき"),
      ...crowd(70, "ここワイも踊ってる"),
      // 中盤: 定型文の直後に勢いが落ち、約60秒後に復帰の急増が来る。
      ...crowd(760, phrase),
      ...chatter(765, 825, 0.25),
      ...Array.from({ length: 15 }, (_, index) => say(825 + index / 5, "台詞")),
    ];
    const segments = estimateCmSegmentsWithEvidence(posts, 1500);
    expect(segments.some((segment) => segment.startSeconds < 120)).toBe(false);
    const middle = segments.find((segment) => segment.startSeconds >= 700);
    expect(middle).toBeDefined();
    expect(middle!.endSeconds).toBeGreaterThan(800);
  });

  it("OPの終わりの落ち込みから、勢いの立ち上がりまでを提案する", () => {
    const posts = [
      ...chatter(0, 160, 2),
      ...crowd(65, "OPすき"),
      ...chatter(160, 250, 0.4),
      ...chatter(250, 900, 2),
    ];
    const found = proposals(estimateCmSegmentsWithEvidence(posts, 900));
    expect(found).toHaveLength(1);
    expect(found[0].startSeconds).toBeGreaterThanOrEqual(150);
    expect(found[0].startSeconds).toBeLessThanOrEqual(165);
    expect(found[0].endSeconds).toBeGreaterThanOrEqual(235);
    expect(found[0].endSeconds).toBeLessThanOrEqual(255);
    expect(found[0].reasons).toContain("start:opening-end");
  });

  it("OPの後のCM中に小さな盛り上がりがあっても、短い区間で切らない", () => {
    const posts = [
      ...chatter(0, 160, 2),
      ...crowd(65, "OPすき"),
      ...chatter(160, 190, 0.2),
      ...chatter(190, 220, 0.6),
      ...chatter(220, 250, 0.3),
      ...chatter(250, 900, 2),
    ];
    const found = proposals(estimateCmSegmentsWithEvidence(posts, 900));
    expect(found).toHaveLength(1);
    expect(found[0].endSeconds).toBeGreaterThanOrEqual(235);
  });

  it("EDの前に静かな枠があれば、EDの始まりまでを提案する", () => {
    const posts = [
      ...chatter(0, 1500, 2),
      ...chatter(1500, 1550, 0.4),
      ...crowd(1553, "EDすき", 6),
      ...chatter(1555, 1800, 1.5),
    ];
    const found = proposals(estimateCmSegmentsWithEvidence(posts, 1800));
    expect(found).toHaveLength(1);
    expect(found[0].startSeconds).toBeGreaterThanOrEqual(1490);
    expect(found[0].startSeconds).toBeLessThanOrEqual(1505);
    expect(found[0].endSeconds).toBeGreaterThanOrEqual(1540);
    expect(found[0].endSeconds).toBeLessThanOrEqual(1555);
    expect(found[0].reasons).toContain("end:ending-start");
  });

  it("本編から続けてEDに入る回では、EDの前をCMとして提案しない", () => {
    const posts = [...chatter(0, 1800, 2), ...crowd(1553, "EDすき", 6)];
    expect(proposals(estimateCmSegmentsWithEvidence(posts, 1800))).toEqual([]);
  });

  it("EDの前の落ち込みが一時的で、枠全体が静かでなければCMとして提案しない", () => {
    const posts = [
      ...chatter(0, 1450, 2),
      ...chatter(1450, 1480, 0.8),
      ...chatter(1480, 1553, 1.8),
      ...crowd(1553, "EDすき", 6),
      ...chatter(1555, 1800, 1.5),
    ];
    const reasons = proposals(estimateCmSegmentsWithEvidence(posts, 1800)).flatMap(
      (segment) => segment.reasons,
    );
    expect(reasons).not.toContain("end:ending-start");
  });

  it("EDの前に長く静かな場面が続いても、本編の終盤をCMとして提案しない", () => {
    const posts = [
      ...chatter(0, 1350, 2),
      ...chatter(1350, 1553, 0.7),
      ...crowd(1553, "EDすき", 6),
      ...chatter(1555, 1800, 1.5),
    ];
    const reasons = proposals(estimateCmSegmentsWithEvidence(posts, 1800)).flatMap(
      (segment) => segment.reasons,
    );
    expect(reasons).not.toContain("end:ending-start");
  });

  it("書き込みの少ない回では、EDの前の数件の揺れをCMとして提案しない", () => {
    const posts = [
      ...chatter(0, 1515, 0.3),
      ...chatter(1515, 1550, 0.12),
      ...crowd(1553, "EDすき", 6),
      ...chatter(1555, 1800, 0.3),
    ];
    const found = proposals(estimateCmSegmentsWithEvidence(posts, 1800));
    expect(found.filter((segment) => segment.startSeconds >= 1400)).toEqual([]);
  });

  it("CMの話題から急増まで続いても、前後より静かでない区間は提案しない", () => {
    const talk = (rate: number) => [
      ...chatter(0, 300, 2),
      say(300, "CM入った"),
      ...chatter(301, 390, rate),
      ...Array.from({ length: 40 }, (_, index) => say(390 + index / 8, "神回だった")),
      ...chatter(395, 900, 2),
    ];
    const busy = estimateCmSegmentsWithEvidence(talk(2), 900);
    expect(proposals(busy)).toEqual([]);
    expect(busy.flatMap((segment) => segment.reasons)).toContain("counter:busy-inside");
    // 同じ発言でも、その間の勢いが落ちていればCMとして提案する。
    const quiet = proposals(estimateCmSegmentsWithEvidence(talk(0.6), 900));
    expect(quiet).toHaveLength(1);
    expect(quiet[0].reasons).toContain("inside:quiet-inside");
  });

  it("CM入りの直前に本編の盛り上がりがあっても、CM中の急増と混同して除かない", () => {
    const posts = [
      ...chatter(0, 294, 1.5),
      ...Array.from({ length: 30 }, (_, index) => say(294 + index / 5, "うおお")),
      ...chatter(300, 360, 0.3),
      ...chatter(360, 900, 1.5),
    ];
    const found = proposals(estimateCmSegmentsWithEvidence(posts, 900));
    expect(found).toHaveLength(1);
    expect(found[0].startSeconds).toBeGreaterThanOrEqual(290);
    expect(found[0].endSeconds).toBeLessThanOrEqual(365);
  });

  it("CM途中の急増で打ち切らず、後続のアイキャッチまでの長い候補も作る", () => {
    const posts = [
      ...chatter(0, 300, 2),
      ...crowd(300, "CM入った", 3),
      ...chatter(305, 420, 0.3),
      // 広告の途中で盛り上がる。
      ...Array.from({ length: 12 }, (_, index) => say(350 + index / 4, "バンドスナッチすき")),
      ...crowd(420, "アイキャッチ", 3),
      ...Array.from({ length: 15 }, (_, index) => say(423 + index / 5, "台詞")),
      ...chatter(425, 900, 2),
    ];
    const lengths = proposals(estimateCmSegmentsWithEvidence(posts, 900)).map(
      (segment) => segment.endSeconds - segment.startSeconds,
    );
    expect(lengths.some((length) => length >= 100)).toBe(true);
  });

  it("明けを発言で確かめられれば、勢いの落ち込みまで戻って提案する", () => {
    // CM中も雑談が続き、5秒ごとの落ち込みは「低下が続く」とみなすほど深くない。
    const dip = (recovery: CmPostFeatures[]) =>
      estimateCmSegmentsWithEvidence(
        [...chatter(0, 300, 2), ...chatter(300, 370, 1), ...recovery, ...chatter(370, 900, 2)],
        900,
      );
    const spoken = proposals(dip([say(370, "CM明け"), say(371, "CM終わった")]));
    expect(spoken).toHaveLength(1);
    expect(spoken[0].startSeconds).toBeGreaterThanOrEqual(290);
    expect(spoken[0].startSeconds).toBeLessThanOrEqual(310);
    expect(spoken[0].endSeconds).toBeGreaterThanOrEqual(355);
    expect(spoken[0].endSeconds).toBeLessThanOrEqual(375);
    // 急増だけでは、本編の静かな場面から盛り上がった場合と区別できない。
    const surge = Array.from({ length: 30 }, (_, index) => say(370 + index / 6, "うおお"));
    expect(proposals(dip(surge))).toEqual([]);
  });

  it("CMの語がなく復帰点だけが明瞭なら、逆方向に探して参考表示に留める", () => {
    const posts = [
      ...chatter(0, 240, 2),
      // 勢いが150秒かけて少しずつ落ち、どこでCMに入ったかは決められない。
      ...Array.from({ length: 30 }, (_, index) =>
        chatter(240 + index * 5, 245 + index * 5, 2 * 0.1 ** ((index * 5) / 150)),
      ).flat(),
      ...Array.from({ length: 15 }, (_, index) => say(390 + index / 5, "おい見ろよ")),
      ...chatter(393, 900, 2),
    ];
    const segments = estimateCmSegmentsWithEvidence(posts, 900);
    expect(proposals(segments)).toEqual([]);
    const reference = segments.find(
      (segment) => segment.endSeconds > 370 && segment.startSeconds < 390,
    );
    expect(reference?.reasons).toContain("missing-start");
  });

  it("同じIDの連投・IDが不明な投稿・欠損だけではCMを作らない", () => {
    const sameId = Array.from({ length: 10 }, (_, index) =>
      extractCmPostFeatures(300 + index, "CM入った", { authorId: "same0001" }),
    );
    const unknown = Array.from({ length: 10 }, (_, index) =>
      extractCmPostFeatures(600 + index, "CM長い"),
    );
    const posts = [
      ...chatter(0, 1200, 2).filter(
        // 片方のスレが取得できていない範囲。
        (post) => !(post.offsetSeconds >= 900 && post.offsetSeconds < 1000),
      ),
      ...sameId,
      ...unknown,
    ];
    const found = proposals(estimateCmSegmentsWithEvidence(posts, 1200));
    expect(found.some((segment) => segment.startSeconds >= 880 && segment.endSeconds <= 1020)).toBe(
      false,
    );
    const atSameId = found.find(
      (segment) => segment.startSeconds <= 310 && segment.endSeconds >= 300,
    );
    // 一人の連投でも入りの根拠は1人分に留まり、明けの根拠がないため提案しない。
    expect(atSameId).toBeUndefined();
  });

  it("承認済み・手動の区間と重なる候補を作らず、却下した範囲を再提案しない", () => {
    const posts = [
      ...chatter(0, 300, 2),
      ...crowd(300, "CM入った", 3),
      ...chatter(305, 390, 0.3),
      ...Array.from({ length: 15 }, (_, index) => say(390 + index / 5, "おい見ろよ")),
      ...chatter(393, 900, 2),
    ];
    const locked = estimateCmSegmentsWithEvidence(posts, 900, {
      locked: [{ startSeconds: 290, endSeconds: 380 }],
    });
    expect(proposals(locked).some((segment) => segment.startSeconds < 380)).toBe(false);
    const rejected = estimateCmSegmentsWithEvidence(posts, 900, {
      rejected: [{ startSeconds: 285, endSeconds: 390 }],
    });
    expect(proposals(rejected)).toEqual([]);
  });

  it("合計制約に合わせるために根拠の薄い区間を足さない", () => {
    const posts = chatter(0, 900, 2);
    const segments = estimateCmSegmentsWithEvidence(posts, 900, {
      constraints: [
        {
          fromSeconds: 0,
          toSeconds: 900,
          totalCmSeconds: 120,
          toleranceSeconds: 10,
          source: "stream-length",
        },
      ],
    });
    expect(proposals(segments)).toEqual([]);
  });
});

/** 指定した窓だけに根拠を置いた5秒ごとの列を作る。 */
function evidenceAt(length: number, marks: Record<number, readonly CmEvidenceItem[]>) {
  return Array.from({ length }, (_, index): CmBinEvidence => {
    const items = marks[index] ?? [];
    const total = (scale: CmEvidenceItem["scale"]) =>
      items.reduce((sum, item) => sum + (item.scale === scale ? item.weight : 0), 0);
    return {
      startSeconds: index * 5,
      observed: true,
      count: 0,
      commercial: total("commercial"),
      program: total("program"),
      enter: total("enter"),
      exit: total("exit"),
      evidence: [...items],
    };
  });
}

const ENTER_CUE: CmEvidenceItem = { scale: "enter", kind: "enter-cue", weight: 1 };
const DROP_EDGE: CmEvidenceItem = { scale: "enter", kind: "drop-edge", weight: 0.7 };
const RETURN_CUE: CmEvidenceItem = { scale: "exit", kind: "return-cue", weight: 1 };
const SURGE: CmEvidenceItem = { scale: "exit", kind: "surge", weight: 1 };
const NO_GAP: CmCoverage = { observed: [], unobserved: [] };

const complete = (candidates: readonly CmCandidate[]) =>
  candidates.filter((item) => item.hasStart && item.hasEnd && !item.crossesGap);
const rangesOf = (candidates: readonly CmCandidate[]) =>
  candidates.map((item) => [item.startSeconds, item.endSeconds]);

describe("確認済みの別の回の広告の文", () => {
  const knowledge = {
    adPhrases: new Set(["広告の題名"]),
    adOpenings: new Map([["広告の題名", 0]]),
    programPhrases: new Set<string>(),
  };
  const estimate = (posts: readonly CmPostFeatures[], withKnowledge: boolean) =>
    proposals(estimateCmSegmentsWithEvidence(posts, 1500, withKnowledge ? { knowledge } : {}));

  it("CMの前から投稿が少なく落ち込みが出なくても、1人の書き込みを入りとして提案する", () => {
    const posts = [
      // 本編のうちに少しずつ静かになり、CMの入りでは勢いが変わらない。
      ...chatter(0, 600, 2),
      ...chatter(600, 680, 1.3),
      ...chatter(680, 760, 0.85),
      ...chatter(760, 960, 0.55),
      say(900, "広告の題名"),
      ...Array.from({ length: 15 }, (_, index) => say(960 + index / 5, "おい見ろよ")),
      ...chatter(963, 1500, 2),
    ];
    const near = (segments: readonly CmSegment[]) =>
      segments.filter((segment) => Math.abs(segment.startSeconds - 900) <= 5);
    expect(near(estimate(posts, false))).toEqual([]);
    const found = near(estimate(posts, true));
    expect(found).toHaveLength(1);
    expect(found[0].reasons).toEqual(expect.arrayContaining(["start:known-ad-phrase"]));
    expect(found[0].endSeconds).toBeGreaterThanOrEqual(950);
    expect(found[0].endSeconds).toBeLessThanOrEqual(960);
  });

  it("OPの曲の間や、盛り上がっている本編で1人が書いただけでは提案しない", () => {
    const surgeAt = (at: number) =>
      Array.from({ length: 25 }, (_, index) => say(at + index / 5, "おい見ろよ"));
    const posts = [
      ...chatter(0, 1500, 2),
      ...crowd(30, "OPすき"),
      say(45, "広告の題名"),
      ...surgeAt(130),
      say(700, "広告の題名"),
      ...surgeAt(770),
    ];
    expect(estimate(posts, true)).toEqual([]);
  });
});

describe("明けからの逆探索", () => {
  it("補正後に上限を超える強い入りがあっても、弱い入りとの候補を残す", () => {
    // 60秒の誤った入りは45秒へ補正され、295秒の明けまで250秒になるため使えない。
    const marks = { 48: [DROP_EDGE], 60: [RETURN_CUE] };
    const expected = [[240, 295]];
    const generate = (extra: Record<number, readonly CmEvidenceItem[]>) =>
      complete(generateCmCandidates(evidenceAt(80, { ...marks, ...extra }), 5, [], NO_GAP));
    expect(rangesOf(generate({}))).toEqual(expected);
    expect(rangesOf(generate({ 12: [ENTER_CUE] }))).toEqual(expected);
  });

  it("上限ちょうどの組み合わせは残し、弱い入りとの候補も並べて選択に任せる", () => {
    const candidates = complete(
      generateCmCandidates(
        evidenceAt(80, { 14: [ENTER_CUE], 48: [DROP_EDGE], 60: [RETURN_CUE] }),
        5,
        [],
        NO_GAP,
      ),
    );
    expect(rangesOf(candidates)).toEqual([
      [55, 295],
      [240, 295],
    ]);
  });

  it("急増だけの明けでは、弱い入りまで広げない", () => {
    const candidates = generateCmCandidates(
      evidenceAt(80, { 12: [ENTER_CUE], 48: [DROP_EDGE], 60: [SURGE] }),
      5,
      [],
      NO_GAP,
    );
    expect(complete(candidates)).toEqual([]);
  });

  it("使える組み合わせが空白をまたぐものだけなら、片側だけの候補も参考に残す", () => {
    const during: CmEvidenceItem = { scale: "commercial", kind: "during-cue", weight: 0.6 };
    const candidates = generateCmCandidates(
      evidenceAt(80, { 20: [ENTER_CUE], 58: [during], 60: [SURGE] }),
      5,
      [],
      {
        observed: [],
        unobserved: [{ startSeconds: 120, endSeconds: 200, reason: "thread-gap" }],
      },
    );
    expect(complete(candidates)).toEqual([]);
    expect(candidates.some((item) => !item.hasStart && item.endSeconds === 295)).toBe(true);
  });

  it("誤ったCM入りの発言が先にあっても、明けの発言の手前のCMを提案する", () => {
    // 5秒あたり12件の実況が、240〜300秒だけ1件に落ちる。
    const log = (mistaken: readonly CmPostFeatures[]) => [
      ...chatter(0, 240, 2.4),
      ...chatter(240, 300, 0.2),
      say(300, "CM明け"),
      ...chatter(300, 600, 2.4),
      ...mistaken,
    ];
    const ranges = (mistaken: readonly CmPostFeatures[]) =>
      proposals(estimateCmSegmentsWithEvidence(log(mistaken), 600)).map((item) => [
        item.startSeconds,
        item.endSeconds,
      ]);
    expect(ranges([])).toEqual([[240, 295]]);
    expect(ranges([say(62, "CM入った")])).toEqual([[240, 295]]);
  });
});

describe("パートへの言及の扱い", () => {
  /** 5秒に2件の実況が、100〜130秒だけ1件に減る。130秒の最初の発言だけを替える。 */
  const log = (word: string, cues?: CmPostFeatures["cues"]) =>
    Array.from({ length: 60 }, (_, bin) => {
      const count = bin >= 20 && bin < 26 ? 1 : 2;
      return Array.from({ length: count }, (_, index) => {
        const target = bin === 26 && index === 0;
        const post = say(bin * 5 + (index * 5) / count, target ? word : "草");
        return target && cues ? { ...post, cues } : post;
      });
    }).flat();

  it("「後半戦が楽しみ」という感想では、短い谷を提案しない", () => {
    expect(proposals(estimateCmSegmentsWithEvidence(log("草"), 300))).toEqual([]);
    expect(proposals(estimateCmSegmentsWithEvidence(log("後半戦が楽しみ"), 300))).toEqual([]);
    expect(proposals(estimateCmSegmentsWithEvidence(log("Aパート長かった"), 300))).toEqual([]);
  });

  it("書き出しの版2の part は発言の種類がわからないため、弱い根拠として扱う", () => {
    expect(proposals(estimateCmSegmentsWithEvidence(log("草", ["part"]), 300))).toEqual([]);
  });

  it("後半の開始を伝える発言は、明けの根拠として手前の谷を探す", () => {
    const found = proposals(estimateCmSegmentsWithEvidence(log("Bパート始まった"), 300));
    expect(found.map((item) => [item.startSeconds, item.endSeconds])).toEqual([[100, 125]]);
    expect(found[0].reasons).toContain("end:part-start");
  });
});

describe("候補の生成", () => {
  it("入りから順方向に、範囲内のすべての明けを候補にする", () => {
    const evidence = Array.from({ length: 60 }, (_, index) => ({
      startSeconds: index * 5,
      observed: true,
      count: 0,
      commercial: 0,
      program: 0,
      enter: index === 10 ? 1 : 0,
      exit: index === 20 || index === 30 ? 1 : 0,
      evidence: [],
    }));
    const candidates = generateCmCandidates(evidence, 5, [], { observed: [], unobserved: [] });
    expect(
      candidates
        .filter((candidate) => candidate.hasStart && candidate.hasEnd)
        .map((c) => [c.startSeconds, c.endSeconds]),
    ).toEqual([
      [50, 95],
      [50, 145],
    ]);
  });

  it("反応の遅れを補正した後の長さが上限を超える候補を作らない", () => {
    const evidence = Array.from({ length: 80 }, (_, index) => ({
      startSeconds: index * 5,
      observed: true,
      count: 0,
      commercial: 0,
      program: 0,
      enter: index === 10 ? 1 : 0,
      exit: index === 55 || index === 58 ? 1 : 0,
      evidence:
        index === 10 ? [{ scale: "enter" as const, kind: "enter-cue" as const, weight: 1 }] : [],
    }));
    const candidates = generateCmCandidates(evidence, 5, [], { observed: [], unobserved: [] });
    // 発言で知ったCM入りは15秒前へ補正する。290秒の明けは窓の幅では240秒に収まるが、補正すると250秒になる。
    expect(candidates.map((c) => [c.startSeconds, c.endSeconds])).toEqual([[35, 270]]);
  });
});

describe("書き出したデータでの再現", () => {
  it("連番に置き換えた特徴からも画面と同じ推定結果を得られる", () => {
    const posts = [
      ...chatter(0, 300, 2),
      ...crowd(300, "CM入った", 3),
      ...chatter(305, 390, 0.3),
      ...Array.from({ length: 15 }, (_, index) => say(390 + index / 5, "おい見ろよ")),
      ...chatter(393, 600, 2),
      ...crowd(600, "アイキャッチ", 1),
      ...chatter(601, 660, 0.3),
      say(660, "Bパート始まった"),
      ...chatter(661, 900, 2),
    ];
    const exported = JSON.parse(JSON.stringify(anonymizeCmPostFeatures(posts))) as CmPostFeatures[];
    const expected = estimateCmSegmentsWithEvidence(posts, 900);
    expect(expected.flatMap((segment) => segment.reasons)).toEqual(
      expect.arrayContaining(["start:eyecatch", "end:part-start"]),
    );
    expect(estimateCmSegmentsWithEvidence(exported, 900)).toEqual(expected);
  });
});
