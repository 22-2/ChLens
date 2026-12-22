import { describe, expect, it } from "vite-plus/test";

import { evaluateCmSegments } from "./evaluation";
import type { CmSegment } from "./types";

describe("CM推定の評価", () => {
  it("重複と本編を飛ばす秒数を区別し、境界誤差を測る", () => {
    const segment = (id: string, startSeconds: number, endSeconds: number): CmSegment => ({
      id,
      startSeconds,
      endSeconds,
      confidence: 1,
      reasons: [],
      status: "candidate",
    });
    expect(
      evaluateCmSegments(
        [segment("a", 8, 22), segment("b", 20, 25)],
        [{ startSeconds: 10, endSeconds: 20 }],
        [],
      ),
    ).toMatchObject({
      matches: 1,
      precision: 0.5,
      recall: 1,
      meanBoundaryErrorSeconds: 2,
      maxBoundaryErrorSeconds: 2,
      falsePositiveSeconds: 7,
    });
  });

  it("開始・終了の符号付き誤差、長さの誤差、見落とした秒数、累積のずれを測る", () => {
    const result = evaluateCmSegments(
      [
        {
          id: "a",
          startSeconds: 95,
          endSeconds: 150,
          confidence: 1,
          reasons: [],
          status: "candidate",
        },
      ],
      [
        { startSeconds: 100, endSeconds: 160 },
        { startSeconds: 400, endSeconds: 430 },
      ],
      [],
      [200, 500],
    );
    expect(result).toMatchObject({
      meanStartErrorSeconds: -5,
      meanEndErrorSeconds: -10,
      meanLengthErrorSeconds: 5,
      missedSeconds: 40,
      cumulativeDifferences: [
        { seconds: 200, differenceSeconds: -5 },
        { seconds: 500, differenceSeconds: -35 },
      ],
    });
  });
});
