import { getReplyHeatLevel } from "src/view/browser/utils/reply-heat";
import { describe, expect, it } from "vite-plus/test";

describe("getReplyHeatLevel", () => {
  it("返信数を3件・5件・10件の境目で3段階に分ける", () => {
    expect(getReplyHeatLevel(0)).toBe("none");
    expect(getReplyHeatLevel(2)).toBe("none");
    expect(getReplyHeatLevel(3)).toBe("warm");
    expect(getReplyHeatLevel(4)).toBe("warm");
    expect(getReplyHeatLevel(5)).toBe("hot");
    expect(getReplyHeatLevel(9)).toBe("hot");
    expect(getReplyHeatLevel(10)).toBe("blaze");
    expect(getReplyHeatLevel(100)).toBe("blaze");
  });
});
