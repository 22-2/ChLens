import { describe, expect, it } from "vite-plus/test";

import { estimateCmSegments } from "./estimate-cm-segments";
import { extractCmPostFeatures } from "./post-features";

describe("CM区間の推定", () => {
  it("CMの手がかりから復帰までを候補にし、開始と終了の遅れを補正する", () => {
    const posts = [extractCmPostFeatures(40, "ＣＭ"), extractCmPostFeatures(90, "CM明け")];
    expect(estimateCmSegments(posts, 120)).toMatchObject([
      {
        startSeconds: 25,
        endSeconds: 85,
        confidence: 0.65,
        reasons: ["cue-cm"],
        status: "candidate",
      },
    ]);
  });

  it("投稿がない範囲をCMと決めつけない", () => {
    expect(estimateCmSegments([], 1800)).toEqual([]);
  });

  it("復帰の手がかりがない候補は本編を含む恐れがあるため自動提案しない確信度にする", () => {
    const segments = estimateCmSegments([extractCmPostFeatures(40, "CM")], 1800);
    expect(segments).toHaveLength(1);
    expect(segments[0]).toMatchObject({ confidence: 0.2, reasons: ["cue-cm", "missing-recovery"] });
  });
});
