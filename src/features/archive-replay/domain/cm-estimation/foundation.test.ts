import { describe, expect, it } from "vite-plus/test";

import { extractCmPostFeatures } from "./post-features";
import { checkCmTotals, createStreamLengthConstraint, parseStreamDuration } from "./total-check";
import type { CmSegment } from "./types";

describe("CM推定の基礎", () => {
  it("全角を正規化し、CM明けを復帰として区別する", () => {
    expect(extractCmPostFeatures(10, "ＣＭ入り >>12 提供").cues).toEqual(["cm", "sponsor"]);
    expect(extractCmPostFeatures(20, "CM明け").cues).toEqual(["return"]);
    expect(extractCmPostFeatures(10, "ＣＭ >>12").hasAnchor).toBe(true);
  });

  it("CMの不在や一般的な提供の話を放送中のCMと誤認しない", () => {
    expect(extractCmPostFeatures(10, "今回CMないの？").cues).toEqual(["absent"]);
    expect(extractCmPostFeatures(10, "CMが来ない").cues).toEqual(["absent"]);
    expect(extractCmPostFeatures(10, "CMなし").cues).toEqual(["absent"]);
    expect(extractCmPostFeatures(10, "技術を提供しろ").cues).toEqual([]);
    expect(extractCmPostFeatures(10, "提供絵が良い").cues).toEqual(["sponsor"]);
  });

  it("配信時間を解釈し、不正な秒数や放送時間を超える値を拒む", () => {
    expect(["58:47", "1:06:55", "5847"].map(parseStreamDuration)).toEqual([3527, 4015, 3527]);
    expect(parseStreamDuration("1:60:00")).toBeNull();
    expect(parseStreamDuration("12:99")).toBeNull();
    expect(createStreamLengthConstraint(1800, 1801)).toBeNull();
  });

  it("範囲外と却下を除き、重複を二重に数えず合計との差を返す", () => {
    const segment = (
      id: string,
      startSeconds: number,
      endSeconds: number,
      status: CmSegment["status"] = "candidate",
    ): CmSegment => ({ id, startSeconds, endSeconds, status, confidence: 1, reasons: [] });
    const constraint = createStreamLengthConstraint(100, 70)!;
    expect(
      checkCmTotals(
        [segment("a", -5, 20), segment("b", 10, 40), segment("c", 70, 100, "rejected")],
        [constraint],
      )[0],
    ).toMatchObject({ segmentTotalSeconds: 40, differenceSeconds: 10 });
  });
});
