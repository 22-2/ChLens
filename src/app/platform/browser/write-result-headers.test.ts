// @vitest-environment node
import {
  startWriteResultHeaderCapture,
  WriteResultHeaderStore,
} from "src/app/platform/browser/write-result-headers";
import { GET_WRITE_RESULT_HEADERS_MESSAGE } from "src/app/platform/browser/write-result-headers-protocol";
import { describe, expect, it, vi } from "vite-plus/test";
import type browser from "webextension-polyfill";

const loggerMock = vi.hoisted(() => ({ error: vi.fn() }));
vi.mock("src/app/logger", () => ({ createLogger: () => loggerMock }));

type Details = browser.WebRequest.OnHeadersReceivedDetailsType;

function createDetails(overrides: Partial<Details> = {}): Details {
  return {
    requestId: "1",
    url: "https://example.com/test/bbs.cgi",
    method: "POST",
    frameId: 3,
    parentFrameId: 0,
    tabId: 10,
    type: "sub_frame",
    timeStamp: 0,
    statusLine: "HTTP/1.1 200 OK",
    statusCode: 200,
    thirdParty: false,
    responseHeaders: [
      { name: "Content-Type", value: "text/html" },
      { name: "X-Resnum", value: " 42 " },
      { name: "x-postplace", value: "board/123" },
      { name: "Set-Cookie", value: "secret=1" },
    ],
    ...overrides,
  } as Details;
}

const sender = (tabId: number, frameId: number) =>
  ({ tab: { id: tabId }, frameId }) as browser.Runtime.MessageSender;

describe("書き込み結果ヘッダーの控え", () => {
  it("投稿結果のヘッダーだけを、問い合わせた同じタブとフレームへ一度だけ渡す", async () => {
    const store = new WriteResultHeaderStore();
    store.record(createDetails());
    const message = { type: GET_WRITE_RESULT_HEADERS_MESSAGE };

    await expect(store.handleMessage(message, sender(10, 4))).resolves.toEqual({});
    await expect(store.handleMessage(message, sender(10, 3))).resolves.toEqual({
      resNum: "42",
      postPlace: "board/123",
    });
    await expect(store.handleMessage(message, sender(10, 3))).resolves.toEqual({});
  });

  it("ヘッダーの無い次の投稿で、前回のレス番号を消す", () => {
    const store = new WriteResultHeaderStore();
    store.record(createDetails());
    store.record(createDetails({ responseHeaders: [] }));
    expect(store.take(10, 3)).toEqual({});
  });

  it("POST以外やタブ外の通信は控えず、古い記録は時間切れで捨てる", () => {
    let now = 0;
    const store = new WriteResultHeaderStore(() => now);
    store.record(createDetails({ method: "GET" }));
    store.record(createDetails({ tabId: -1 }));
    expect(store.take(10, 3)).toEqual({});
    expect(store.take(-1, 3)).toEqual({});

    store.record(createDetails());
    now = 60_001;
    expect(store.take(10, 3)).toEqual({});
  });

  it("対象外のメッセージには応答せず、他のリスナーへ任せる", () => {
    const store = new WriteResultHeaderStore();
    expect(store.handleMessage({ type: "shared-http" }, sender(10, 3))).toBeUndefined();
  });

  it("bbs.cgiのサブフレームの応答ヘッダーを受け取るよう登録する", () => {
    const addListener = vi.fn();
    const store = new WriteResultHeaderStore();
    startWriteResultHeaderCapture(
      { onHeadersReceived: { addListener } } as unknown as typeof browser.webRequest,
      store,
    );
    expect(addListener).toHaveBeenCalledExactlyOnceWith(
      expect.any(Function),
      { urls: ["*://*/test/bbs.cgi*"], types: ["sub_frame"] },
      ["responseHeaders"],
    );
    addListener.mock.calls[0][0](createDetails());
    expect(store.take(10, 3).resNum).toBe("42");
  });

  it("webRequestを使えないときは例外にせず、原因をログに残す", () => {
    startWriteResultHeaderCapture(undefined, new WriteResultHeaderStore());

    expect(loggerMock.error).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining("webRequest"),
      { urls: ["*://*/test/bbs.cgi*"] },
    );
  });
});
