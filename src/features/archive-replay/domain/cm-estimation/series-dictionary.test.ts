import { describe, expect, it } from "vite-plus/test";

import { extractCmPostFeatures } from "./post-features";
import {
  type CmConfirmedEpisode,
  createConfirmedEpisode,
  createSeriesDictionary,
  isSameBroadcast,
  suggestSeriesName,
} from "./series-dictionary";

const WEEK = 7 * 24 * 60 * 60 * 1_000;
const DURATION = 1_800;
let serial = 0;
const crowd = (at: number, text: string) =>
  Array.from({ length: 3 }, (_, index) =>
    extractCmPostFeatures(at + index, text, { authorId: `anon${serial++}x` }),
  );

function episode(
  week: number,
  options: { seriesName?: string; adAt?: number; startAt?: number } = {},
): CmConfirmedEpisode {
  const { seriesName = "架空アニメ", adAt = 700, startAt = week * WEEK } = options;
  return createConfirmedEpisode({
    seriesName,
    broadcast: { startAt, durationSeconds: DURATION },
    posts: [...crowd(adAt, "架空の広告"), ...crowd(1_200, "決め台詞")],
    segments: [{ startSeconds: adAt - 5, endSeconds: adAt + 60 }],
  });
}

const target = { startAt: 5 * WEEK, durationSeconds: DURATION };

describe("作品ごとの辞書", () => {
  it("同じ作品の別々の2回がそろってから、後の回も含めて手掛かりにする", () => {
    expect(createSeriesDictionary([], "架空アニメ", target)).toEqual({ episodeCount: 0 });
    const single = createSeriesDictionary([episode(1)], "架空アニメ", target);
    expect(single.episodeCount).toBe(1);
    expect(single.knowledge!.adPhrases.size).toBe(0);

    const both = createSeriesDictionary([episode(1), episode(6)], "架空アニメ", target);
    expect(both.episodeCount).toBe(2);
    expect([...both.knowledge!.adPhrases]).toEqual(["架空の広告"]);
    expect([...both.knowledge!.adOpenings]).toEqual([["架空の広告", 5]]);
    expect([...both.knowledge!.programPhrases]).toEqual(["決め台詞"]);
  });

  it("採点用に、対象回より前の回だけへ絞れる", () => {
    const episodes = [episode(1), episode(6)];
    expect(createSeriesDictionary(episodes, "架空アニメ", target, "previous").episodeCount).toBe(1);
  });

  it("対象回自身は、開始時刻を変えて読み込んでも辞書に入れない", () => {
    const own = episode(5, { startAt: target.startAt + 40_000 });
    expect(createSeriesDictionary([episode(1), own], "架空アニメ", target).episodeCount).toBe(1);
  });

  it("別の作品の回を混ぜず、表記の違いだけなら同じ作品とみなす", () => {
    const episodes = [
      episode(1),
      episode(2, { seriesName: "架空あにめ " }),
      episode(3, { seriesName: "架空アニメ（BS）" }),
      episode(4, { seriesName: "別の作品" }),
    ];
    expect(createSeriesDictionary(episodes, "架空アニメ", target).episodeCount).toBe(2);
    expect(createSeriesDictionary(episodes, "  ", target)).toEqual({ episodeCount: 0 });
  });

  it("続けて放送された回は、数秒重なっても別の放送として扱う", () => {
    const next = { startAt: target.startAt + (DURATION - 10) * 1_000, durationSeconds: DURATION };
    expect(isSameBroadcast(target, next)).toBe(false);
    // 途中までしか読み込まなかった場合も、同じ放送とみなす。
    expect(isSameBroadcast(target, { startAt: target.startAt, durationSeconds: 600 })).toBe(true);
  });

  it("重なった確認済みの区間を1つにまとめて記録する", () => {
    const record = createConfirmedEpisode({
      seriesName: " 架空アニメ ",
      broadcast: target,
      posts: [],
      segments: [
        { startSeconds: 720, endSeconds: 780 },
        { startSeconds: 1_500, endSeconds: 1_560 },
        { startSeconds: 700, endSeconds: 730 },
      ],
    });
    expect(record.seriesName).toBe("架空アニメ");
    expect(record.segments).toEqual([
      { startSeconds: 700, endSeconds: 780 },
      { startSeconds: 1_500, endSeconds: 1_560 },
    ]);
  });
});

describe("作品名の初期値", () => {
  it("スレ名に含まれる記録済みの作品名を、詳しいものから選ぶ", () => {
    const saved = ["架空アニメ", "架空アニメ 第2期", "別の作品"];
    expect(suggestSeriesName(["架空アニメ第2期 #3 実況"], saved, "")).toBe("架空アニメ 第2期");
    expect(suggestSeriesName(["架空アニメ #3 実況"], saved, "")).toBe("架空アニメ");
  });

  it("記録がなければ検索語を使い、スレ名に含まれない名前は入れない", () => {
    expect(suggestSeriesName(["架空アニメ #3 実況"], [], "架空アニメ")).toBe("架空アニメ");
    expect(suggestSeriesName(["略称 #3 実況"], ["架空アニメ"], "架空アニメ")).toBe("");
    expect(suggestSeriesName(["架空アニメ #3 実況"], [], "")).toBe("");
  });
});
