import { describe, expect, it } from "vite-plus/test";

import {
  calculateCommentDisplayDelays,
  calculateCommentPlaybackWindow,
  CommentClockOffsetEstimator,
} from "./flow";

const NOW = 1_800_000_000_500;

describe("calculateCommentDisplayDelays", () => {
  it("投稿時刻の間隔の比を保ち、次の取得より前に流し切る", () => {
    const delays = calculateCommentDisplayDelays({
      postedTimes: [NOW - 5_000, NOW - 4_500, NOW - 1_000, NOW],
      receivedAt: NOW,
      updateIntervalMilliseconds: 5_000,
    });
    expect(delays[0]).toBe(0);
    expect(delays[1]).toBeCloseTo(300);
    expect(delays[2]).toBeCloseTo(2_400);
    expect(delays[3]).toBeCloseTo(3_000);
  });

  it("更新間隔が長くても、削る時間は2秒までにする", () => {
    expect(calculateCommentPlaybackWindow(5_000)).toBe(3_000);
    expect(calculateCommentPlaybackWindow(20_000)).toBe(18_000);
  });

  it("前回の取得より古いコメントは待たせず、一斉にも流さない", () => {
    const delays = calculateCommentDisplayDelays({
      postedTimes: [NOW - 60_000, NOW - 59_000, NOW - 58_000],
      receivedAt: NOW,
      updateIntervalMilliseconds: 5_000,
    });
    expect(delays).toEqual([0, 120, 240]);
  });

  it("秒までの時刻しかないコメントは、同じ秒の中へ散らす", () => {
    const second = NOW - 2_500;
    const delays = calculateCommentDisplayDelays({
      postedTimes: [second, second],
      receivedAt: NOW,
      updateIntervalMilliseconds: 5_000,
    });
    expect(delays[1] - delays[0]).toBeCloseTo(300);
  });

  it("時刻を読めないコメントは隣に合わせ、全件読めなければ先頭以外を不規則に散らす", () => {
    const partial = calculateCommentDisplayDelays({
      postedTimes: [null, NOW - 2_000, null],
      receivedAt: NOW,
      updateIntervalMilliseconds: 5_000,
    });
    expect(new Set(partial).size).toBe(1);

    const randomValues = [0.2, 0.8];
    const unknown = calculateCommentDisplayDelays({
      postedTimes: [null, null, null],
      receivedAt: NOW,
      updateIntervalMilliseconds: 5_000,
      random: () => randomValues.shift() ?? 0,
    });
    expect(unknown.map(Math.round)).toEqual([0, 600, 2_400]);
  });
});

describe("CommentClockOffsetEstimator", () => {
  it("PCの時計が遅れていれば最初の取得から補正する", () => {
    expect(new CommentClockOffsetEstimator().observe([NOW + 3_000], NOW)).toBe(-3_000);
  });

  it("PCの時計が進んでいる場合は、標本が揃ってから最も新しいレスで補正する", () => {
    const estimator = new CommentClockOffsetEstimator();
    const offsets = [3_400, 3_100, 9_000, 3_000, 3_600].map((age) =>
      estimator.observe([NOW - age - 500, NOW - age], NOW),
    );
    expect(offsets).toEqual([0, 0, 0, 0, 3_000]);
  });

  it("未来へ書き換えられた日付と読めない日付を、時計のずれとして扱わない", () => {
    const estimator = new CommentClockOffsetEstimator();
    expect(estimator.observe([NOW + 86_400_000], NOW)).toBe(0);
    expect(estimator.observe([null], NOW)).toBe(0);
  });
});
