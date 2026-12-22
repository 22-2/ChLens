import { describe, expect, it } from "vite-plus/test";

import { unionLength } from "./ranges";

describe("区間の和集合の長さ", () => {
  it("重なる区間を一度だけ数える", () => {
    expect(
      unionLength([
        { startSeconds: 0, endSeconds: 80 },
        { startSeconds: 1, endSeconds: 79 },
        { startSeconds: 100, endSeconds: 110 },
      ]),
    ).toBe(90);
  });

  it("指定した範囲に切り詰めて数え、空の区間は無視する", () => {
    expect(
      unionLength(
        [
          { startSeconds: -10, endSeconds: 20 },
          { startSeconds: 50, endSeconds: 50 },
          { startSeconds: 90, endSeconds: 200 },
        ],
        { startSeconds: 0, endSeconds: 100 },
      ),
    ).toBe(30);
  });
});
