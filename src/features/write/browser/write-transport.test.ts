import type { HttpResponse } from "src/app/platform/types";
import {
  readWriteIframeMessage,
  submitTauriWrite,
} from "src/features/write/browser/write-transport";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const fetchTauriWriteMock = vi.hoisted(() => vi.fn());
vi.mock("src/app/platform/tauri/WriteTransport", () => ({ fetchTauriWrite: fetchTauriWriteMock }));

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

describe("Tauri版の書き込み応答", () => {
  const ACTION = "https://example.com/test/bbs.cgi";

  function submit(response: Partial<HttpResponse>) {
    fetchTauriWriteMock.mockResolvedValue({
      status: 200,
      headers: {},
      url: ACTION,
      body: "",
      ...response,
    });
    return submitTauriWrite(
      { action: ACTION, charset: "UTF-8", fields: [], referer: PAGE_URL },
      ACTION,
    );
  }

  beforeEach(() => fetchTauriWriteMock.mockReset());

  it.each<{ headers: Record<string, string>; wait: string }>([
    { headers: {}, wait: "少し" },
    { headers: { "retry-after": "12" }, wait: "約12秒" },
  ])("429では$wait待って送り直すよう案内する", async ({ headers, wait }) => {
    // 制限ページに成功と読める文言があっても、結果として扱わない。
    const body = "<html><head><title>書きこみました</title></head></html>";
    await expect(submit({ status: 429, headers, body })).resolves.toEqual({
      type: "error",
      message: `アクセス制限中です。${wait}待ってから送り直してください (HTTP 429)`,
    });
  });

  it("判定できない応答は従来どおり状態コードを示す", async () => {
    await expect(submit({ status: 502, body: "<html></html>" })).resolves.toEqual({
      type: "error",
      message: "書き込み結果を判定できませんでした (HTTP 502)",
    });
  });
});
