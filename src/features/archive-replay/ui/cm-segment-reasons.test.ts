import { describe, expect, it } from "vite-plus/test";

import { describeCmSegmentReasons } from "./cm-segment-reasons";

describe("CM候補の根拠の表示", () => {
  it("開始・内部・終了・反証・注意に分けて日本語で示す", () => {
    expect(
      describeCmSegmentReasons([
        "start:enter-cue",
        "inside:ad-reaction",
        "end:surge",
        "end:eyecatch",
        "end:part-start",
        "counter:music",
        "missing-start",
      ]),
    ).toEqual([
      { label: "開始", items: ["CM入りの発言"] },
      { label: "内部", items: ["直後に勢いが落ちる定型文の集中"] },
      { label: "終了", items: ["レスの急増", "アイキャッチ", "後半の開始への反応"] },
      { label: "反証", items: ["OP・EDへの反応"] },
      { label: "注意・その他", items: ["開始不明"] },
    ]);
  });

  it("基準版の理由も表示できる", () => {
    expect(describeCmSegmentReasons(["cue-cm", "recovery-surge"])).toEqual([
      { label: "注意・その他", items: ["CMの発言", "復帰の急増"] },
    ]);
  });
});
