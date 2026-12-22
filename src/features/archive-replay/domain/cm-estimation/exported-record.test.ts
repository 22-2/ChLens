import { describe, expect, it } from "vite-plus/test";

import { estimateCmSegmentsWithEvidence } from "./estimate-with-evidence";
import { type CmExportedRecord, createCmExportedRecord, toKnowledge } from "./exported-record";
import { extractCmPostFeatures } from "./post-features";
import type { CmPostFeatures } from "./types";

let serial = 0;
const say = (offset: number, text: string) =>
  extractCmPostFeatures(offset, text, { authorId: `anon${serial++}x`, series: "架空のスレ" });
function chatter(from: number, to: number, rate: number): CmPostFeatures[] {
  const posts: CmPostFeatures[] = [];
  for (let offset = from; offset < to; offset += 1 / rate) posts.push(say(offset, `雑談${offset}`));
  return posts;
}

describe("CM記録の書き出し", () => {
  it("本文と辞書の文を連番に置き換えても、辞書ありの推定を再現できる", () => {
    const posts = [
      ...chatter(0, 895, 2),
      say(900, "架空の広告"),
      ...chatter(905, 960, 0.3),
      ...Array.from({ length: 15 }, (_, index) => say(960 + index / 5, "おい見ろよ")),
      ...chatter(963, 1500, 2),
    ];
    const knowledge = {
      adPhrases: new Set(["架空の広告", "この回に出ない広告"]),
      adOpenings: new Map([
        ["架空の広告", 5],
        ["この回に出ない広告", 3],
      ]),
      programPhrases: new Set(["この回に出ない台詞"]),
    };
    const json = JSON.stringify(
      createCmExportedRecord({
        durationSeconds: 1500,
        posts,
        segments: [],
        constraints: [],
        dictionaries: [
          { scope: "previous", episodeCount: 0 },
          { scope: "others", episodeCount: 2, knowledge },
        ],
      }),
    );
    for (const secret of ["架空", "この回に出ない", "anon"]) expect(json).not.toContain(secret);

    const record = JSON.parse(json) as CmExportedRecord;
    expect(record.version).toBe(3);
    expect(record.dictionaries).toHaveLength(1);
    const [dictionary] = record.dictionaries!;
    expect(dictionary).toMatchObject({ scope: "others", episodeCount: 2, programPhrases: [] });
    expect(dictionary.adPhrases).toHaveLength(1);

    const expected = estimateCmSegmentsWithEvidence(posts, 1500, { knowledge });
    expect(expected.flatMap((segment) => segment.reasons)).toContain("start:known-ad-phrase");
    expect(
      estimateCmSegmentsWithEvidence(record.posts, record.durationSeconds, {
        knowledge: toKnowledge(dictionary),
      }),
    ).toEqual(expected);
  });
});
