import { readWriteIframeMessage } from "src/features/write/browser/write-transport";
import { describe, expect, it } from "vite-plus/test";

const PAGE_URL = "https://example.com/test/read.cgi/board/123/";

function read(data: unknown) {
  return readWriteIframeMessage(new MessageEvent("message", { data }), PAGE_URL);
}

describe("書き込みiframeからの成功通知", () => {
  it("content scriptが載せたレス番号と投稿先を受け取る", () => {
    expect(read({ type: "success", resNum: 42, postPlace: "board/123" })).toEqual({
      type: "success",
      resNum: 42,
      postPlace: "board/123",
    });
  });

  it.each([
    { label: "文字列", resNum: "42" },
    { label: "0", resNum: 0 },
    { label: "小数", resNum: 1.5 },
    { label: "負数", resNum: -3 },
  ])("レス番号が$labelなら使わない", ({ resNum }) => {
    expect(read({ type: "success", resNum })).toEqual({ type: "success" });
  });
});
