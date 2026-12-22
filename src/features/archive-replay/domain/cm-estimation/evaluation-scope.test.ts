import { describe, expect, it } from "vite-plus/test";

import { evaluateCmWithinScope, intersectRanges } from "./evaluation-scope";
import type { CmSegment } from "./types";

const range = (startSeconds: number, endSeconds: number) => ({ startSeconds, endSeconds });
const segment = (startSeconds: number, endSeconds: number): CmSegment => ({
  id: `cm-${startSeconds}-${endSeconds}`,
  startSeconds,
  endSeconds,
  confidence: 1,
  reasons: [],
  status: "candidate",
});

describe("確認済みの範囲での採点", () => {
  it("未確認の時間にある提案を誤除外にも見落としにも数えない", () => {
    const result = evaluateCmWithinScope({
      segments: [segment(100, 160), segment(700, 760)],
      truth: [range(100, 160), range(900, 960)],
      scope: [range(0, 600)],
    });
    expect(result).toMatchObject({
      confirmedSeconds: 600,
      predictedCount: 1,
      truthCount: 1,
      precision: 1,
      recall: 1,
      falsePositiveSeconds: 0,
      missedSeconds: 0,
    });
  });

  it("範囲の端で切れた区間は秒数だけに使い、一致と境界誤差から外す", () => {
    const result = evaluateCmWithinScope({
      segments: [segment(100, 165), segment(570, 640)],
      truth: [range(100, 160), range(580, 660)],
      scope: [range(0, 600)],
    });
    expect(result).toMatchObject({
      predictedCount: 1,
      truthCount: 1,
      undecidedPredictedCount: 1,
      undecidedTruthCount: 1,
      precision: 1,
      meanEndErrorSeconds: 5,
      // 165秒までの5秒と、570〜580秒の10秒。600秒より後は数えない。
      falsePositiveSeconds: 15,
    });
  });

  it("切れた正解としか重ならない提案は、不一致とも決めない", () => {
    const result = evaluateCmWithinScope({
      segments: [segment(560, 600)],
      truth: [range(560, 700)],
      scope: [range(0, 600)],
    });
    expect(result).toMatchObject({
      predictedCount: 0,
      truthCount: 0,
      undecidedPredictedCount: 1,
      undecidedTruthCount: 1,
      precision: null,
      recall: null,
      falsePositiveSeconds: 0,
      missedSeconds: 0,
    });
  });

  it("未確認の時間をまたぐ累積のずれは、次の同期点から測り直す", () => {
    const input = {
      // 前半は20秒の除外不足、後半は10秒の除外過多。
      segments: [segment(100, 140), segment(900, 970)],
      truth: [range(100, 160), range(900, 960)],
      syncPoints: [0, 300, 800, 1000],
    };
    expect(
      evaluateCmWithinScope({ ...input, scope: [range(0, 400), range(700, 1000)] })
        .maxCumulativeDifferenceSeconds,
    ).toBe(-20);
    expect(
      evaluateCmWithinScope({ ...input, scope: [range(700, 1000)] }).maxCumulativeDifferenceSeconds,
    ).toBe(10);
    // 範囲内に同期点が1つしかなければ、測る区間がないため未評価にする。
    expect(
      evaluateCmWithinScope({ ...input, scope: [range(0, 200)] }).maxCumulativeDifferenceSeconds,
    ).toBeNull();
  });

  it("本編を最も長く飛ばす提案を示し、却下した候補は採点しない", () => {
    const result = evaluateCmWithinScope({
      segments: [
        segment(100, 180),
        segment(300, 350),
        { ...segment(400, 590), status: "rejected" },
      ],
      truth: [range(100, 160)],
      scope: [range(0, 600)],
    });
    expect(result.worstFalsePositive).toEqual({ startSeconds: 300, endSeconds: 350, seconds: 50 });
    expect(result.falsePositiveSeconds).toBe(70);
  });

  it("確認済みの範囲がなければ、秒数も含めて未評価にする", () => {
    expect(
      evaluateCmWithinScope({ segments: [segment(0, 60)], truth: [range(0, 60)], scope: [] }),
    ).toMatchObject({
      confirmedSeconds: 0,
      precision: null,
      recall: null,
      falsePositiveSeconds: null,
      missedSeconds: null,
      maxCumulativeDifferenceSeconds: null,
      worstFalsePositive: null,
    });
  });

  it("確認済みの範囲と観測できた範囲の共通部分を求める", () => {
    expect(intersectRanges([range(0, 100), range(200, 400)], [range(50, 250)])).toEqual([
      range(50, 100),
      range(200, 250),
    ]);
  });
});
