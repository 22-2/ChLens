import { describe, expect, it } from "vite-plus/test";

import { toShortResDate } from "./res-date-display";

describe("レスヘッダの年なし日付", () => {
  it("先頭の年を外し、曜日と時刻は残す", () => {
    expect(toShortResDate("2026/12/07(月) 12:34:56")).toBe("12/07(月) 12:34:56");
  });

  it("年で始まらない表記はそのまま返す", () => {
    expect(toShortResDate("12/07(月) 12:34")).toBe("12/07(月) 12:34");
    expect(toShortResDate("")).toBe("");
  });

  it("日付の後ろに続く文字列は変えない", () => {
    expect(toShortResDate("2026/12/07(月) 12:34:56.78 ID:abc")).toBe(
      "12/07(月) 12:34:56.78 ID:abc",
    );
  });
});
