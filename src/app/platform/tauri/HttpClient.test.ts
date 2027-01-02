// @vitest-environment node
import type { HttpRequestOptions } from "src/app/platform/types";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const invokeMock = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke: invokeMock }));

import { isRateLimited, resetRateLimitsForTest } from "src/app/platform/rate-limit";

import { fetchTauriBinary, TauriHttpClient } from "./HttpClient";

describe("Tauri共有HTTPトランスポート", () => {
  beforeEach(() => {
    // 値として返すと後片付けの関数とみなされ、失敗を返すモックがテストの後に呼ばれる。
    invokeMock.mockReset();
  });

  it("別ウィンドウからも共有Rustコマンドへ要求を渡す", async () => {
    invokeMock.mockResolvedValue({
      status: 200,
      headers: { "last-modified": "yesterday" },
      bodyBase64: btoa(String.fromCharCode(...new TextEncoder().encode("応答"))),
      url: "https://example.com/result",
    });

    const options: HttpRequestOptions = {
      method: "POST",
      headers: { "content-type": "application/octet-stream" },
      body: new Uint8Array([1, 2, 3]).buffer,
      timeout: 500,
      mimeType: "text/plain; charset=utf-8",
    };
    const results = await Promise.all([
      TauriHttpClient.fetch("https://example.com/one", options),
      TauriHttpClient.fetch("https://example.com/two", options),
    ]);

    expect(invokeMock).toHaveBeenCalledTimes(2);
    expect(invokeMock).toHaveBeenCalledWith(
      "shared_http_request",
      expect.objectContaining({
        request: expect.objectContaining({
          bodyBase64: "AQID",
          timeout: 500,
          method: "POST",
        }),
      }),
    );
    expect(results[0]?.body).toBe("応答");
  });

  it("Rust側から文字列で届いた失敗を、理由の読めるErrorにする", async () => {
    invokeMock.mockRejectedValue("HTTP通信に失敗しました: 架空の理由");
    const url = "https://example.com/";
    // toThrowは文字列のままの失敗を通さないので、Errorになったことも確かめられる。
    await expect(TauriHttpClient.fetch(url)).rejects.toThrow("架空の理由");
    await expect(fetchTauriBinary(url)).rejects.toThrow("架空の理由");
  });

  it("バイナリ応答をArrayBufferへ戻す", async () => {
    invokeMock.mockResolvedValue({
      status: 200,
      headers: {},
      bodyBase64: "AAH/",
      url: "https://example.com/image",
    });

    const response = await fetchTauriBinary("https://example.com/image");
    expect([...new Uint8Array(response.body)]).toEqual([0, 1, 255]);
  });

  it("要求を待たせているRust側の期限から、制限の残り時間を返す", async () => {
    invokeMock.mockResolvedValue(45_000);
    const url = "https://example.com/test/read.cgi/board/1/";
    await expect(TauriHttpClient.getRateLimitRemainingMs?.(url)).resolves.toBe(45_000);
    expect(invokeMock).toHaveBeenCalledWith("http_rate_limit_remaining_ms", { url });
  });

  it("429の応答を受けたホストを制限中として記録する", async () => {
    resetRateLimitsForTest();
    invokeMock.mockResolvedValue({
      status: 429,
      headers: {},
      bodyBase64: "",
      url: "https://example.com/subject.txt",
    });

    await TauriHttpClient.fetch("https://example.com/subject.txt");
    expect(isRateLimited("https://example.com/test/bbs.cgi")).toBe(true);
    resetRateLimitsForTest();
  });
});
