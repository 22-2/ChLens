import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vite-plus/test";

type MessageSender = { tab?: { id?: number } };
type MessageListener = (message: unknown, sender: MessageSender) => void;

const backgroundMocks = vi.hoisted(() => ({
  runtime: {
    getURL: vi.fn((path: string) => `chrome-extension://test-extension${path}`),
    onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
  },
  tabs: {
    query: vi.fn(),
    create: vi.fn(),
    get: vi.fn(),
    update: vi.fn(),
    sendMessage: vi.fn(),
    remove: vi.fn(),
    onCreated: { addListener: vi.fn() },
    onUpdated: { addListener: vi.fn() },
    onRemoved: { addListener: vi.fn() },
  },
  windows: {
    getCurrent: vi.fn(),
    update: vi.fn(),
    remove: vi.fn(),
  },
  action: { onClicked: { addListener: vi.fn() } },
  webRequest: { onHeadersReceived: { addListener: vi.fn() } },
}));

vi.mock("webextension-polyfill", () => ({
  default: backgroundMocks,
}));

describe("background", () => {
  let messageListener: MessageListener | undefined;
  let actionClickListener: ((tab: { id?: number; url?: string }) => Promise<void>) | undefined;

  beforeAll(async () => {
    backgroundMocks.runtime.onMessage.addListener.mockImplementation(
      (listener: MessageListener) => {
        messageListener = listener;
      },
    );
    await import("src/background");
    actionClickListener = backgroundMocks.action.onClicked.addListener.mock.calls[0]?.[0];
  });

  beforeEach(() => {
    vi.clearAllMocks();
    backgroundMocks.tabs.query.mockResolvedValue([
      {
        id: 900,
        url: "chrome-extension://test-extension/view/index.html",
        windowId: 12,
      },
    ]);
    backgroundMocks.tabs.sendMessage.mockResolvedValue(undefined);
    backgroundMocks.tabs.get.mockResolvedValue({ id: 900, windowId: 12 });
    backgroundMocks.tabs.update.mockResolvedValue(undefined);
    backgroundMocks.windows.update.mockResolvedValue(undefined);
    backgroundMocks.tabs.remove.mockResolvedValue(undefined);
  });

  it("コンテンツスクリプトから開いた元タブをChLens側の処理後に閉じる", async () => {
    if (!messageListener) throw new Error("背景メッセージリスナーが登録されていません");

    messageListener(
      {
        type: "open-in-new-viewer-tab",
        url: "http://bbs.eddibb.cc/test/read.cgi/liveedge/1788019282/",
      },
      { tab: { id: 321 } },
    );

    await vi.waitFor(() => {
      expect(backgroundMocks.tabs.remove).toHaveBeenCalledWith(321);
    });
    expect(backgroundMocks.tabs.sendMessage).toHaveBeenCalledWith(900, {
      type: "open-tab-in-viewer",
      url: "http://bbs.eddibb.cc/test/read.cgi/liveedge/1788019282/",
    });
  });

  it("ツールバーから開いたとき既存ビューアーのURLを書き換えずに前面に出す", async () => {
    if (!actionClickListener) throw new Error("ツールバークリックのリスナーが登録されていません");

    await actionClickListener({ id: 55, url: "https://example.com/" });

    expect(backgroundMocks.tabs.update).not.toHaveBeenCalledWith(
      900,
      expect.objectContaining({ url: expect.anything() }),
    );
    expect(backgroundMocks.windows.update).toHaveBeenCalledWith(12, { focused: true });
    expect(backgroundMocks.tabs.update).toHaveBeenCalledWith(900, { active: true });
  });

  it("ビューアーが起動中で受け取れない間は送り直し、届いてから元タブを閉じる", async () => {
    if (!messageListener) throw new Error("背景メッセージリスナーが登録されていません");
    backgroundMocks.tabs.sendMessage.mockRejectedValueOnce(
      new Error("Could not establish connection. Receiving end does not exist."),
    );

    messageListener(
      { type: "open-in-new-viewer-tab", url: "https://example.com/test/read.cgi/board/1/" },
      { tab: { id: 323 } },
    );

    await vi.waitFor(() => expect(backgroundMocks.tabs.remove).toHaveBeenCalledWith(323));
    expect(backgroundMocks.tabs.sendMessage).toHaveBeenCalledTimes(2);
  });

  it("ChLens側の処理に失敗した場合は元タブを閉じない", async () => {
    if (!messageListener) throw new Error("背景メッセージリスナーが登録されていません");
    backgroundMocks.tabs.sendMessage.mockRejectedValueOnce(new Error("ビューアーに接続できません"));

    messageListener(
      {
        type: "open-in-new-viewer-tab",
        url: "http://bbs.eddibb.cc/test/read.cgi/liveedge/1788019282/",
      },
      { tab: { id: 322 } },
    );

    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(backgroundMocks.tabs.remove).not.toHaveBeenCalled();
  });
});

describe("webRequestを使えない環境のbackground", () => {
  const { webRequest } = backgroundMocks;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    // manifestに権限がないと、拡張APIの名前空間そのものが undefined になる。
    Object.assign(backgroundMocks, { webRequest: undefined });
  });

  afterEach(() => {
    Object.assign(backgroundMocks, { webRequest });
    vi.unstubAllGlobals();
  });

  it("起動を止めず、画面からの通信を中継する", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => ({
        status: 200,
        headers: new Headers({ "content-type": "text/plain" }),
        arrayBuffer: async () => new TextEncoder().encode("板一覧").buffer,
        url,
      })),
    );

    await import("src/background");
    const relayListener = backgroundMocks.runtime.onMessage.addListener.mock.calls[0]?.[0];
    if (!relayListener) throw new Error("通信を中継するリスナーが登録されていません");

    await expect(
      relayListener({ type: "shared-http-request", url: "https://example.com/bbsmenu.html" }, {}),
    ).resolves.toMatchObject({ ok: true, response: { status: 200, body: "板一覧" } });
  });
});
