import { buildResDateDividers } from "src/features/thread/domain/res-date-dividers";
import { describe, expect, it } from "vite-plus/test";

describe("日付の区切り", () => {
  it("先頭のレスと、日付が変わるレスに区切りを付ける", () => {
    const dividers = buildResDateDividers([
      { num: 1, date: "2026/12/16(火) 23:59:50" },
      { num: 2, date: "2026/12/16(火) 23:59:59" },
      { num: 3, date: "2026/12/17(水) 00:00:01" },
      { num: 4, date: "2026/12/17(水) 00:00:02" },
    ]);
    expect([...dividers]).toEqual([
      [1, "2026/12/16(火)"],
      [3, "2026/12/17(水)"],
    ]);
  });

  it("日付が読めないレスには付けず、前の日付を引き継ぐ", () => {
    const dividers = buildResDateDividers([
      { num: 1, date: "2026/12/16(火) 10:00:00" },
      { num: 2, date: "不明" },
      { num: 3, date: "2026/12/16(火) 10:00:05" },
    ]);
    expect([...dividers.keys()]).toEqual([1]);
  });

  it("dateがなければotherから読む", () => {
    expect(buildResDateDividers([{ num: 1, other: "2026/12/16(火) 10:00:00 ID:abc" }]).get(1)).toBe(
      "2026/12/16(火)",
    );
  });

  it("レスがなければ空", () => {
    expect(buildResDateDividers([]).size).toBe(0);
  });
});
