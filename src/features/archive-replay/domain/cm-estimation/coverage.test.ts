import { describe, expect, it } from "vite-plus/test";

import { binCmPosts, countCueAuthors } from "./binning";
import { detectCmCoverage } from "./coverage";
import { estimateCmSegments } from "./estimate-cm-segments";
import { extractCmPostFeatures } from "./post-features";
import { scoreCmBins } from "./scoring";

function steady(from: number, to: number, series?: string) {
  return Array.from({ length: to - from }, (_, index) =>
    extractCmPostFeatures(from + index + 0.5, "本文", series ? { series } : {}),
  );
}

describe("観測範囲と欠損", () => {
  it("最初のレスより前と最後のレスより後を取得範囲外として区別する", () => {
    const coverage = detectCmCoverage(steady(100, 200), 300);
    expect(coverage.unobserved).toEqual([
      { startSeconds: 0, endSeconds: 100.5, reason: "outside-range" },
      { startSeconds: 199.5, endSeconds: 300, reason: "outside-range" },
    ]);
    expect(coverage.observed).toEqual([{ startSeconds: 100.5, endSeconds: 199.5 }]);
  });

  it("スレ間の空白を取得漏れとして扱う", () => {
    const posts = [...steady(0, 100, "a"), ...steady(200, 300, "b")];
    expect(detectCmCoverage(posts, 300).unobserved).toContainEqual({
      startSeconds: 99.5,
      endSeconds: 200.5,
      reason: "thread-gap",
    });
  });

  it("取得済みでも長く途切れた範囲は判別できない空白にする", () => {
    const posts = [...steady(0, 100), ...steady(250, 300)];
    expect(detectCmCoverage(posts, 300).unobserved).toContainEqual({
      startSeconds: 99.5,
      endSeconds: 250.5,
      reason: "silence",
    });
  });

  it("冒頭の取得前の時間を勢いの低下として数えない", () => {
    const posts = steady(200, 600);
    const coverage = detectCmCoverage(posts, 600);
    const bins = scoreCmBins(binCmPosts(posts, 600, 5, coverage), 120);
    expect(bins[0].activityRatio).toBeNull();
    expect(estimateCmSegments(posts, 600)).toEqual([]);
  });

  it("取得漏れをまたぐ候補は自動提案しない", () => {
    const posts = [
      ...steady(0, 100, "a"),
      extractCmPostFeatures(95, "CM入った", { series: "a" }),
      extractCmPostFeatures(205, "CM明け", { series: "b" }),
      ...steady(200, 400, "b"),
    ];
    const [segment] = estimateCmSegments(posts, 400);
    expect(segment.reasons).toContain("unobserved-gap");
    expect(segment.confidence).toBeLessThan(0.5);
  });
});

describe("人数の集計", () => {
  it("同じIDの連投を一人として数える", () => {
    const posts = Array.from({ length: 5 }, (_, index) =>
      extractCmPostFeatures(index, "CM入った", { authorId: "same0001" }),
    );
    expect(countCueAuthors(binCmPosts(posts, 10, 5), "cm")).toBe(1);
  });

  it("IDが不明な投稿だけなら人数を確定しない", () => {
    const posts = [extractCmPostFeatures(1, "CM入った"), extractCmPostFeatures(2, "CM入った")];
    expect(countCueAuthors(binCmPosts(posts, 10, 5), "cm")).toBeNull();
  });
});
