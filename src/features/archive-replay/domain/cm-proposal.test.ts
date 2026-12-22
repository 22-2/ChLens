import { describe, expect, it } from "vite-plus/test";

import type { CmSegment } from "./cm-estimation/types";
import { getCmAdjustedElapsed, resolveCmPlayback } from "./cm-proposal";

const candidate: CmSegment = {
  id: "a",
  startSeconds: 10,
  endSeconds: 30,
  status: "candidate",
  confidence: 0.8,
  reasons: [],
};
describe("CM再生判定", () => {
  it("補正を含む範囲で未承認だけ提案し、承認済みだけ自動スキップする", () => {
    expect(resolveCmPlayback(12, 2, [candidate], new Set(), 0.5).proposal).toEqual(candidate);
    expect(resolveCmPlayback(12, 2, [candidate], new Set(["a"]), 0.5).proposal).toBeUndefined();
    expect(resolveCmPlayback(28, 2, [candidate], new Set(), 0.5).proposal).toBeUndefined();
    expect(resolveCmPlayback(27, 2, [candidate], new Set(), 0.5).proposal).toBeUndefined();
    expect(
      resolveCmPlayback(12, 2, [{ ...candidate, reasons: ["missing-recovery"] }], new Set(), 0)
        .proposal,
    ).toBeUndefined();
    expect(
      resolveCmPlayback(12, 2, [{ ...candidate, status: "approved" }], new Set(), 0.5).skip?.id,
    ).toBe("a");
    expect(
      resolveCmPlayback(12, 2, [{ ...candidate, status: "rejected" }], new Set(), 0.5).skip,
    ).toBeUndefined();
  });
  it("途中の承認区間と重複を考慮して経過を求める", () => {
    const approved: CmSegment = { ...candidate, status: "approved" };
    expect(
      getCmAdjustedElapsed(27, 2, [
        approved,
        { ...approved, id: "b", startSeconds: 20, endSeconds: 40 },
        candidate,
      ]),
    ).toEqual({ elapsedSeconds: 10, excludedSeconds: 15 });
  });
});
