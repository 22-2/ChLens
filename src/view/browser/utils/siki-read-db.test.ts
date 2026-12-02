// @vitest-environment node
import { parseSikiReadDb } from "src/view/browser/utils/siki-read-db";
import { describe, expect, it } from "vite-plus/test";

function line(record: Record<string, unknown>): string {
  return JSON.stringify(record);
}

describe("Siki既読データ（read.db）", () => {
  it("同じ_idの行は最後の行を採る", () => {
    const text = [
      line({ _id: "a", k: "100", l: 1_000, cr: 5, updatedAt: { $$date: 1_000 } }),
      line({ _id: "a", k: "100", l: 3_000, cr: 42, updatedAt: { $$date: 3_000 } }),
    ].join("\n");

    expect(parseSikiReadDb(text)).toEqual([
      { threadKey: "100", currentRead: 42, lastReadAt: 3_000 },
    ]);
  });

  it("$$deletedの行は、その_idの既読を消す", () => {
    const text = [
      line({ _id: "a", k: "100", l: 1_000, cr: 5 }),
      line({ $$deleted: true, _id: "a" }),
      line({ _id: "b", k: "200", l: 2_000, cr: 7 }),
    ].join("\n");

    expect(parseSikiReadDb(text).map((record) => record.threadKey)).toEqual(["200"]);
  });

  it("同じスレに複数の_idがあれば、更新が新しいほうを採る", () => {
    const text = [
      line({ _id: "old", k: "100", l: 1_000, cr: 90, updatedAt: { $$date: 1_000 } }),
      line({ _id: "new", k: "100", l: 5_000, cr: 10, updatedAt: { $$date: 5_000 } }),
    ].join("\n");

    expect(parseSikiReadDb(text)).toEqual([
      { threadKey: "100", currentRead: 10, lastReadAt: 5_000 },
    ]);
  });

  it("crが無い・0以下のスレは既読として引き継がない", () => {
    const text = [
      line({ _id: "a", k: "100", l: 1_000 }),
      line({ _id: "b", k: "200", l: 1_000, cr: 0 }),
      line({ _id: "c", k: "300", l: 1_000, cr: 12 }),
    ].join("\n");

    expect(parseSikiReadDb(text).map((record) => record.threadKey)).toEqual(["300"]);
  });

  it("壊れた行は読み飛ばし、ほかの行は取り込む", () => {
    const text = ["{ここは壊れたJSON", "", line({ _id: "a", k: "100", l: 1_000, cr: 3 })].join(
      "\n",
    );

    expect(parseSikiReadDb(text)).toEqual([
      { threadKey: "100", currentRead: 3, lastReadAt: 1_000 },
    ]);
  });
});
