import { describe, expect, it } from "vite-plus/test";

import { estimateCmSegmentsWithEvidence } from "./estimate-with-evidence";
import {
  buildPhraseProfile,
  type CmEpisodeRecord,
  summarizeEpisodeBursts,
  toPhraseKnowledge,
} from "./phrase-profile";
import { extractCmPostFeatures } from "./post-features";
import type { CmPostFeatures } from "./types";

let serial = 0;
const say = (offset: number, text: string) =>
  extractCmPostFeatures(offset, text, { authorId: `anon${serial++}x` });
const crowd = (at: number, text: string) =>
  Array.from({ length: 4 }, (_, index) => say(at + index, text));
function chatter(from: number, to: number, rate: number): CmPostFeatures[] {
  const posts: CmPostFeatures[] = [];
  for (let offset = from; offset < to; offset += 1 / rate) posts.push(say(offset, `雑談${offset}`));
  return posts;
}

function episode(
  broadcastAt: number,
  adAt: number,
  confirmedSegments?: CmEpisodeRecord["confirmedSegments"],
  extraPosts: readonly CmPostFeatures[] = [],
): CmEpisodeRecord {
  return {
    seriesKey: "作品A/局A",
    broadcastAt,
    bursts: summarizeEpisodeBursts([
      ...chatter(0, 1500, 2),
      ...crowd(60, "OPすき"),
      ...crowd(adAt, "プリオケかえして"),
      ...crowd(adAt + 13, "バンドスナッチすき"),
      ...extraPosts,
    ]),
    ...(confirmedSegments ? { confirmedSegments } : {}),
  };
}

describe("過去回の定型文の集計", () => {
  it("回ごとの出現・前後の勢い・一緒に出る文と順序・文脈を集計する", () => {
    const profile = buildPhraseProfile([
      episode(1, 700, [{ startSeconds: 690, endSeconds: 780 }]),
      episode(2, 460, [{ startSeconds: 450, endSeconds: 540 }]),
    ]);
    const ad = profile.get("プリオケかえして")!;
    expect(ad).toMatchObject({ episodes: 2, bursts: 2, lastSeenAt: 2 });
    expect(ad.contexts).toEqual({ commercial: 2, program: 0, unconfirmed: 0 });
    expect(ad.neighbors[0]).toMatchObject({
      phraseKey: "バンドスナッチすき",
      meanDeltaSeconds: 13,
    });
    expect(profile.get("opすき")!.contexts).toEqual({ commercial: 0, program: 2, unconfirmed: 0 });
  });

  it("確認済みの文脈がそろった文だけを手掛かりにし、未確認の反復は使わない", () => {
    const confirmed = toPhraseKnowledge(
      buildPhraseProfile([
        episode(1, 700, [{ startSeconds: 690, endSeconds: 780 }]),
        episode(2, 460, [{ startSeconds: 450, endSeconds: 540 }]),
      ]),
    );
    expect(confirmed.adPhrases.has("プリオケかえして")).toBe(true);
    expect(confirmed.programPhrases.has("opすき")).toBe(true);
    const unconfirmed = toPhraseKnowledge(buildPhraseProfile([episode(1, 700), episode(2, 460)]));
    expect(unconfirmed.adPhrases.size).toBe(0);
    expect(unconfirmed.programPhrases.size).toBe(0);
  });

  it("1回の放送で何度集中しても1回と数え、別の回でも確認できるまで手掛かりにしない", () => {
    const repeated = episode(
      1,
      700,
      [{ startSeconds: 690, endSeconds: 780 }],
      [...crowd(750, "プリオケかえして"), ...crowd(1200, "OPすき")],
    );
    const single = buildPhraseProfile([repeated]);
    expect(single.get("プリオケかえして")).toMatchObject({
      episodes: 1,
      bursts: 2,
      contexts: { commercial: 1, program: 0, unconfirmed: 0 },
    });
    const singleKnowledge = toPhraseKnowledge(single);
    expect(singleKnowledge.adPhrases.size).toBe(0);
    expect(singleKnowledge.programPhrases.size).toBe(0);

    const both = toPhraseKnowledge(
      buildPhraseProfile([repeated, episode(2, 460, [{ startSeconds: 450, endSeconds: 540 }])]),
    );
    expect(both.adPhrases.has("プリオケかえして")).toBe(true);
    expect(both.programPhrases.has("opすき")).toBe(true);
  });

  it("同じ放送の記録が分かれていても、別の回として数えない", () => {
    const confirmedSegments = [
      { startSeconds: 690, endSeconds: 780 },
      { startSeconds: 1090, endSeconds: 1180 },
    ];
    const profile = buildPhraseProfile([
      episode(1, 700, confirmedSegments),
      episode(1, 1100, confirmedSegments),
    ]);
    expect(profile.get("プリオケかえして")).toMatchObject({
      episodes: 1,
      bursts: 2,
      contexts: { commercial: 1, program: 0, unconfirmed: 0 },
    });
    expect(toPhraseKnowledge(profile).adPhrases.size).toBe(0);
  });

  it("2回のCMで確認できた文でも、本編で一度でも集中していれば手掛かりにしない", () => {
    const profile = buildPhraseProfile([
      episode(1, 700, [{ startSeconds: 690, endSeconds: 780 }], crowd(1200, "プリオケかえして")),
      episode(2, 460, [{ startSeconds: 450, endSeconds: 540 }]),
    ]);
    expect(profile.get("プリオケかえして")!.contexts).toEqual({
      commercial: 2,
      program: 1,
      unconfirmed: 0,
    });
    const knowledge = toPhraseKnowledge(profile);
    expect(knowledge.adPhrases.has("プリオケかえして")).toBe(false);
    expect(knowledge.programPhrases.has("プリオケかえして")).toBe(false);
  });

  it("保存する集計に、投稿者と少人数の投稿を含めない", () => {
    const bursts = summarizeEpisodeBursts([
      ...crowd(60, "OPすき"),
      say(100, "ひとりだけの感想"),
      say(200, "OPすき"),
    ]);
    expect(bursts).toEqual([
      {
        phraseKey: "opすき",
        startSeconds: 50,
        firstSeconds: 60,
        cues: ["music", "opening"],
        before60: 0,
        after60: 5,
      },
    ]);
  });

  it("別作品・別局の回を混ぜない", () => {
    expect(() =>
      buildPhraseProfile([episode(1, 700), { ...episode(2, 460), seriesKey: "作品B/局A" }]),
    ).toThrow(RangeError);
  });

  it("CMの始まりで毎回出る広告の文だけに、始まりからの遅れを付ける", () => {
    const knowledge = toPhraseKnowledge(
      buildPhraseProfile([
        episode(1, 700, [{ startSeconds: 692, endSeconds: 780 }]),
        episode(2, 460, [{ startSeconds: 448, endSeconds: 540 }]),
      ]),
    );
    // 「バンドスナッチすき」は始まりの21〜25秒後に出るため、CM中の文ではあっても入りの手掛かりにしない。
    expect([...knowledge.adPhrases].sort()).toEqual(["バンドスナッチすき", "プリオケかえして"]);
    expect([...knowledge.adOpenings]).toEqual([["プリオケかえして", 10]]);
  });

  it("OPの曲の間に出た広告の文は、本編にも出る文として除かない", () => {
    const opening = crowd(90, "プリオケかえして");
    const profile = buildPhraseProfile([
      episode(1, 700, [{ startSeconds: 690, endSeconds: 780 }], opening),
      episode(2, 460, [{ startSeconds: 450, endSeconds: 540 }], opening),
    ]);
    expect(profile.get("プリオケかえして")).toMatchObject({
      contexts: { commercial: 2, program: 2, unconfirmed: 0 },
      programOutsideMusic: 0,
    });
    const knowledge = toPhraseKnowledge(profile);
    expect(knowledge.adPhrases.has("プリオケかえして")).toBe(true);
    expect(knowledge.programPhrases.has("プリオケかえして")).toBe(false);
    expect(knowledge.programPhrases.has("opすき")).toBe(true);
  });

  it("過去回がなくても単話で推定でき、過去回ありなしを同じ回で比べられる", () => {
    const knowledge = toPhraseKnowledge(
      buildPhraseProfile([
        episode(1, 700, [{ startSeconds: 690, endSeconds: 780 }]),
        episode(2, 460, [{ startSeconds: 450, endSeconds: 540 }]),
      ]),
    );
    // CMの語はなく、広告への反応の後に勢いが落ち、約60秒後に本編へ戻る。
    const today = [
      ...chatter(0, 895, 2),
      ...crowd(900, "プリオケかえして"),
      ...chatter(905, 960, 0.3),
      ...Array.from({ length: 15 }, (_, index) => say(960 + index / 5, "おい見ろよ")),
      ...chatter(963, 1500, 2),
    ];
    const without = estimateCmSegmentsWithEvidence(today, 1500);
    const withKnowledge = estimateCmSegmentsWithEvidence(today, 1500, { knowledge });
    expect(Array.isArray(without)).toBe(true);
    const reasonsNear = (segments: typeof without) =>
      segments.filter((segment) => segment.startSeconds <= 905 && segment.endSeconds >= 900);
    expect(
      reasonsNear(withKnowledge).some((segment) =>
        segment.reasons.includes("inside:known-ad-phrase"),
      ),
    ).toBe(true);
  });
});
