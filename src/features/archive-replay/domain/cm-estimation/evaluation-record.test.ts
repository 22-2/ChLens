import { describe, expect, it } from "vite-plus/test";

import { scoreCmRecord } from "./evaluation-record";
import type { CmExportedRecord } from "./exported-record";
import { anonymizeCmPostFeatures, extractCmPostFeatures } from "./post-features";
import type { CmPostFeatures } from "./types";

let serial = 0;
const say = (offset: number, text: string) =>
  extractCmPostFeatures(offset, text, { authorId: `anon${serial++}x` });
const chatter = (from: number, to: number, rate: number) => {
  const posts: CmPostFeatures[] = [];
  for (let offset = from; offset < to; offset += 1 / rate) posts.push(say(offset, "雑談"));
  return posts;
};

/** 300〜360秒のCMと、取得範囲外の840秒以降を持つ記録。 */
function createRecord(overrides: Partial<CmExportedRecord> = {}): CmExportedRecord {
  const posts = [
    ...chatter(0, 300, 2),
    say(300, "CM入った"),
    say(301, "CM入った"),
    ...chatter(302, 360, 0.3),
    say(360, "CM明け"),
    ...chatter(361, 840, 2),
  ];
  return {
    version: 3,
    durationSeconds: 1200,
    // 書き出しと同じく、連番に置き換えてJSONを往復させる。
    posts: JSON.parse(JSON.stringify(anonymizeCmPostFeatures(posts))) as CmPostFeatures[],
    ...overrides,
  };
}

const review = {
  truth: [
    { startSeconds: 295, endSeconds: 358 },
    { startSeconds: 900, endSeconds: 960 },
  ],
  confirmed: [{ startSeconds: 0, endSeconds: 1200 }],
};

describe("書き出した記録の採点", () => {
  it("提案と全候補を分け、ログを取得できなかった時間を採点から外す", () => {
    const scores = scoreCmRecord(createRecord(), review);
    expect(scores.map(({ method, target }) => [method, target])).toEqual([
      ["baseline", "proposals"],
      ["baseline", "all"],
      ["evidence", "proposals"],
      ["evidence", "all"],
    ]);
    const { evaluation } = scores[2];
    expect(evaluation.confirmedSeconds).toBeGreaterThan(830);
    expect(evaluation.confirmedSeconds).toBeLessThanOrEqual(840);
    // 900秒からのCMはログがなく候補にできないため、見落としに数えない。
    expect(evaluation).toMatchObject({ predictedCount: 1, truthCount: 1, precision: 1, recall: 1 });
  });

  it("合計の制約がある記録では、制約を使った推定を別に採点する", () => {
    const constraints = [
      {
        fromSeconds: 0,
        toSeconds: 800,
        totalCmSeconds: 60,
        toleranceSeconds: 10,
        source: "sync-anchors" as const,
      },
    ];
    const methods = scoreCmRecord(createRecord({ constraints }), review).map(
      ({ method }) => method,
    );
    expect(methods.filter((method) => method === "evidence-with-constraints")).toHaveLength(2);
  });

  it("辞書のある記録では、辞書を使った推定を範囲ごとに分けて採点する", () => {
    const empty = { adPhrases: [], adOpenings: [], programPhrases: [] };
    const scores = scoreCmRecord(
      createRecord({
        dictionaries: [
          { scope: "previous", episodeCount: 1, ...empty },
          { scope: "others", episodeCount: 3, ...empty },
        ],
      }),
      review,
    );
    const proposalsOf = (method: string) =>
      scores.find((score) => score.method === method && score.target === "proposals")?.evaluation;
    expect(proposalsOf("evidence-with-previous")).toEqual(proposalsOf("evidence"));
    expect(proposalsOf("evidence-with-others")).toEqual(proposalsOf("evidence"));
  });

  it("推定を再現できない版や、矛盾した確認範囲を採点しない", () => {
    expect(() => scoreCmRecord(createRecord({ version: 1 }), review)).toThrow("版1");
    expect(() =>
      scoreCmRecord(createRecord(), {
        ...review,
        unconfirmed: [{ startSeconds: 500, endSeconds: 600, reason: "映像の欠落" }],
      }),
    ).toThrow("500〜600秒");
    expect(() =>
      scoreCmRecord(createRecord(), {
        ...review,
        truth: [{ startSeconds: 100, endSeconds: 90 }],
      }),
    ).toThrow("100〜90秒");
  });
});
