// @vitest-environment node
import { describeThreadFetch } from "src/features/auto-refresh/browser/thread-fetch-progress";
import { describe, expect, it } from "vite-plus/test";

const START = 1_000_000;

describe("describeThreadFetch", () => {
  it.each([
    { elapsedMs: 0, phase: "fetching", label: null },
    { elapsedMs: 400, phase: "fetching", label: null },
    // タイマーが少し早く届いても、1秒目の表示を遅らせない。
    { elapsedMs: 990, phase: "slow", label: "読み込み中" },
    { elapsedMs: 4_000, phase: "slow", label: "読み込み中" },
    { elapsedMs: 5_000, phase: "stalled", label: "応答待ち 5秒" },
    { elapsedMs: 12_000, phase: "stalled", label: "応答待ち 12秒" },
  ])("取得開始から$elapsedMsミリ秒なら$phaseになる", ({ elapsedMs, phase, label }) => {
    expect(
      describeThreadFetch({ startedAt: START, limitedUntil: null, now: START + elapsedMs }),
    ).toEqual({ phase, label });
  });

  it("取得していなければ追従状態の表示を置き換えない", () => {
    expect(describeThreadFetch({ startedAt: null, limitedUntil: null, now: START })).toEqual({
      phase: "idle",
      label: null,
    });
  });

  it.each([
    { remainingMs: 44_100, label: "制限中 あと45秒" },
    { remainingMs: 200_000, label: "制限中 あと3分20秒" },
    { remainingMs: 3_900_000, label: "制限中 あと1時間5分" },
  ])("制限中は取得の有無によらず残り時間を示す: $label", ({ remainingMs, label }) => {
    for (const startedAt of [null, START - 30_000]) {
      expect(
        describeThreadFetch({ startedAt, limitedUntil: START + remainingMs, now: START }),
      ).toEqual({ phase: "rateLimited", label });
    }
  });

  it("制限が明けた後の応答待ちには、制限で待った時間を含めない", () => {
    expect(
      describeThreadFetch({
        startedAt: START,
        limitedUntil: START + 45_000,
        now: START + 47_000,
      }),
    ).toEqual({ phase: "slow", label: "読み込み中" });
  });
});
