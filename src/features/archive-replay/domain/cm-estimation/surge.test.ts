import { describe, expect, it } from "vite-plus/test";

import { extractCmPostFeatures } from "./post-features";
import { detectCmSurges } from "./surge";

/** 指定した秒の範囲に、1秒あたり `perSecond` 件ずつ均等に投稿を置く。 */
function steady(fromSeconds: number, toSeconds: number, perSecond: number) {
  return Array.from({ length: (toSeconds - fromSeconds) * perSecond }, (_, index) =>
    extractCmPostFeatures(fromSeconds + index / perSecond, "本文"),
  );
}

describe("レスの急増の検出", () => {
  it("直前の勢いより急に増えた場面を、件数が増えた最初の秒で返す", () => {
    const posts = [...steady(0, 100, 1), ...steady(100, 103, 5), ...steady(103, 200, 1)];
    expect(detectCmSurges(posts, 200)).toMatchObject([{ onsetSeconds: 100 }]);
  });

  it("静かな区間の後に普段の勢いへ戻っただけでは急増としない", () => {
    const posts = [...steady(0, 60, 2), ...steady(120, 180, 2)];
    expect(detectCmSurges(posts, 180)).toEqual([]);
  });

  it("件数が少ない窓は比率が大きくても急増としない", () => {
    const posts = [...steady(50, 51, 4)];
    expect(detectCmSurges(posts, 100)).toEqual([]);
  });

  it("続いている急増は一つにまとめ、間が空いた急増は分ける", () => {
    const posts = [
      ...steady(0, 100, 1),
      ...steady(100, 110, 5),
      ...steady(110, 200, 1),
      ...steady(200, 203, 6),
      ...steady(203, 300, 1),
    ];
    expect(detectCmSurges(posts, 300).map((surge) => surge.onsetSeconds)).toEqual([100, 200]);
  });

  it("投稿や再生時間がなければ空を返す", () => {
    expect(detectCmSurges([], 100)).toEqual([]);
    expect(detectCmSurges(steady(0, 10, 1), 0)).toEqual([]);
  });
});
