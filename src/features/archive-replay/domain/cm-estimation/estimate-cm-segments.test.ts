import { describe, expect, it } from "vite-plus/test";

import { estimateCmSegments } from "./estimate-cm-segments";
import { extractCmPostFeatures } from "./post-features";

function range(from: number, to: number) {
  return Array.from({ length: to - from }, (_, index) => from + index);
}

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

  it("改善版のために分けたCMへの言及も、基準版では従来どおりCMの手がかりに数える", () => {
    const starts = ["CM入った", "CMで聞いたセリフ多いな", "CM開けた"].map((text) =>
      estimateCmSegments(
        [extractCmPostFeatures(40, text), extractCmPostFeatures(90, "CM明け")],
        120,
      ).map(({ startSeconds, endSeconds, reasons }) => ({ startSeconds, endSeconds, reasons })),
    );
    expect(starts[0]).toHaveLength(1);
    expect(starts[1]).toEqual(starts[0]);
    expect(starts[2]).toEqual(starts[0]);
  });

  it("復帰の語がなくても、本編へ戻ったときのレスの急増を終了の根拠にする", () => {
    const posts = [
      ...range(0, 40).map((offset) => extractCmPostFeatures(offset + 0.5, "本文")),
      extractCmPostFeatures(40, "CM"),
      // 台詞の復唱のように、本編の同じ場面への反応が数秒に集まる。
      ...range(0, 12).map((index) => extractCmPostFeatures(92 + index / 10, "台詞")),
      ...range(94, 200).map((offset) => extractCmPostFeatures(offset + 0.5, "本文")),
    ];
    expect(estimateCmSegments(posts, 200)[0]).toMatchObject({
      startSeconds: 25,
      endSeconds: 87,
      confidence: 0.65,
      reasons: ["cue-cm", "activity-drop", "recovery-surge"],
    });
  });

  it("CMの語の直後の急増はCM入りへの反応として復帰とみなさない", () => {
    const posts = [
      ...range(0, 40).map((offset) => extractCmPostFeatures(offset + 0.5, "本文")),
      extractCmPostFeatures(40, "CM"),
      ...range(0, 12).map((index) => extractCmPostFeatures(42 + index / 10, "CMか")),
      ...range(0, 12).map((index) => extractCmPostFeatures(92 + index / 10, "台詞")),
      ...range(94, 200).map((offset) => extractCmPostFeatures(offset + 0.5, "本文")),
    ];
    expect(estimateCmSegments(posts, 200)[0]).toMatchObject({
      startSeconds: 25,
      endSeconds: 87,
      reasons: expect.arrayContaining(["recovery-surge"]),
    });
  });

  it("投稿がない範囲をCMと決めつけない", () => {
    expect(estimateCmSegments([], 1800)).toEqual([]);
  });

  it("復帰の手がかりがない候補は本編を含む恐れがあるため自動提案しない確信度にする", () => {
    const segments = estimateCmSegments([extractCmPostFeatures(40, "CM")], 1800);
    expect(segments).toHaveLength(1);
    // 最後のレスより後は取得範囲外なので、空白をまたぐ理由も併記される。
    expect(segments[0]).toMatchObject({
      confidence: 0.2,
      reasons: expect.arrayContaining(["cue-cm", "missing-recovery"]),
    });
  });

  it("根拠不足の後続区間を確信度の高い候補へ結合しない", () => {
    const posts = [
      extractCmPostFeatures(40, "CM"),
      extractCmPostFeatures(90, "CM明け"),
      extractCmPostFeatures(90, "CM"),
    ];
    const segments = estimateCmSegments(posts, 400);
    expect(segments).toHaveLength(2);
    expect(segments[0]).toMatchObject({ startSeconds: 25, endSeconds: 85, confidence: 0.65 });
    expect(segments[1]).toMatchObject({
      startSeconds: 75,
      confidence: 0.2,
      reasons: expect.arrayContaining(["cue-cm", "missing-recovery"]),
    });
  });
});
