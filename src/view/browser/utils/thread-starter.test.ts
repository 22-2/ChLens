import type { IRes } from "src/service-container";
import { isThreadStarter } from "src/view/browser/utils/thread-starter";
import { describe, expect, it } from "vite-plus/test";

const first: IRes = {
  num: 1,
  name: "",
  mail: "",
  date: "2026/11/18(水) 12:00:00",
  id: "abcd",
  message: "",
};
const reply: IRes = { ...first, num: 2, date: "2026/11/18(水) 18:00:00" };

describe("スレ主バッジの判定", () => {
  it("1番はIDがなくてもスレ主として表示する", () => {
    expect(isThreadStarter({ ...first, id: undefined }, undefined)).toBe(true);
  });
  it("1番と同日・同一IDのレスだけを照合する", () => {
    expect(isThreadStarter(reply, first)).toBe(true);
    expect(isThreadStarter({ ...reply, date: "2026/11/19(木) 01:00:00" }, first)).toBe(false);
    expect(isThreadStarter({ ...reply, id: "other" }, first)).toBe(false);
    expect(isThreadStarter(reply, undefined)).toBe(false);
  });
  it("ID非表示や日付不明では別人をスレ主と推定しない", () => {
    for (const id of ["", "0", "???"]) {
      expect(isThreadStarter({ ...reply, id }, { ...first, id })).toBe(false);
    }
    expect(isThreadStarter({ ...reply, date: "不明" }, first)).toBe(false);
    expect(
      isThreadStarter({ ...reply, date: "2026/02/30" }, { ...first, date: "2026/02/30" }),
    ).toBe(false);
  });
});
