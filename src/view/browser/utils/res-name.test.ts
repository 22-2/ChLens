import { isDefaultResName } from "src/view/browser/utils/res-name";
import { describe, expect, it } from "vite-plus/test";

describe("既定の名前の判定", () => {
  it("名無しを含む名前を既定とみなす", () => {
    expect(isDefaultResName("名無しさん")).toBe(true);
    expect(isDefaultResName("<b>エッヂの名無し</b>")).toBe(true);
  });

  it("コテハンやトリップ付きの名前は既定とみなさない", () => {
    expect(isDefaultResName("テスト太郎")).toBe(false);
    expect(isDefaultResName("名無しさん </b>◆abcDEF<b>")).toBe(false);
  });

  it("名前が空のときも既定とみなさない", () => {
    expect(isDefaultResName("")).toBe(false);
  });
});
