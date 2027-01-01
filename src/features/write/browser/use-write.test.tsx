import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { HOSTNAME } from "packages/chlib/src/url/hosts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const {
  dispatchMock,
  fetchMock,
  fetchTauriWriteMock,
  getStore2StringMock,
  getThreadsMock,
  setStore2StringMock,
  setupWriteHeadersMock,
} = vi.hoisted(() => ({
  dispatchMock: vi.fn(),
  fetchMock: vi.fn(),
  fetchTauriWriteMock: vi.fn(),
  getStore2StringMock: vi.fn(() => null as string | null),
  getThreadsMock: vi.fn(),
  setStore2StringMock: vi.fn(() => Promise.resolve()),
  setupWriteHeadersMock: vi.fn(() => Promise.resolve()),
}));

vi.mock("src/app", () => ({
  platform: {
    http: {
      fetch: fetchMock,
      setupWriteHeaders: setupWriteHeadersMock,
    },
  },
}));

vi.mock("src/app/platform/runtime", () => ({
  isTauriRuntime: () => true,
}));

vi.mock("src/app/platform/tauri/WriteTransport", () => ({
  fetchTauriWrite: fetchTauriWriteMock,
}));

vi.mock("src/app/Store2Storage", () => ({
  getStore2String: getStore2StringMock,
  setStore2String: setStore2StringMock,
}));

vi.mock("src/service-container/index", () => ({
  container: {
    board: { getThreads: getThreadsMock },
    config: {
      get: vi.fn(() => ""),
      ready: vi.fn((callback: () => void) => callback()),
    },
    message: {
      on: vi.fn(),
      off: vi.fn(),
    },
  },
}));

vi.mock("src/view/browser/state/tabs/use-tab-store", () => ({
  useTabStore: () => ({ dispatch: dispatchMock }),
}));

vi.mock("src/view/browser/utils/thread-write-sync", () => ({
  notifyThreadWriteCompleted: vi.fn(),
  notifyThreadWriteStarted: vi.fn(),
  resolveWriteSuccessDelayMs: vi.fn(() => 0),
}));

import { useWrite } from "src/features/write/browser/use-write";
import { parseTauriWriteResult } from "src/features/write/browser/write-transport";
import {
  notifyThreadWriteCompleted,
  resolveWriteSuccessDelayMs,
} from "src/view/browser/utils/thread-write-sync";
import { collectWriteConfirmationFields } from "src/view/browser/utils/write-confirmation";

const THREAD_URL = "https://example.com/test/read.cgi/software/1/";
const NEXT_THREAD_URL = "https://example.com/test/read.cgi/software/2/";

describe("useWrite", () => {
  beforeEach(() => {
    vi.mocked(notifyThreadWriteCompleted).mockClear();
    vi.mocked(resolveWriteSuccessDelayMs).mockReturnValue(0);
    getStore2StringMock.mockReturnValue(null);
    setStore2StringMock.mockClear();
    dispatchMock.mockClear();
    fetchMock.mockReset();
    fetchTauriWriteMock.mockReset();
    getThreadsMock.mockReset();
    setupWriteHeadersMock.mockClear();
  });

  describe("スレ立てモード", () => {
    const BOARD_URL = "https://example.com/software/";
    const RESULT_URL = "https://example.com/test/bbs.cgi";

    it("板を起点にスレ立ての項目を送り、立てたスレを一覧から探して知らせる", async () => {
      fetchTauriWriteMock.mockResolvedValue({
        status: 200,
        headers: {},
        url: RESULT_URL,
        body: "<html><head><title>書きこみました</title></head></html>",
      });
      const createdThread = {
        url: "https://example.com/test/read.cgi/software/1800000000/",
        title: "新しいスレ",
        resCount: 1,
        createdAt: Date.now(),
      };
      getThreadsMock.mockResolvedValue({ threads: [createdThread], message: null });
      const onCreated = vi.fn();
      const { result } = renderHook(() =>
        useWrite(BOARD_URL, {
          tabId: "board-tab",
          threadCreate: { subject: "新しいスレ", onCreated },
        }),
      );

      act(() => result.current.setMessage("1の本文"));
      await act(async () => result.current.submit());

      expect(fetchTauriWriteMock).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          action: RESULT_URL,
          bootstrapUrl: BOARD_URL,
          referer: BOARD_URL,
        }),
      );
      // 日本語はShift_JISで百分率エンコードされるため、ASCIIの項目だけを確かめる。
      const params = new URLSearchParams(
        new TextDecoder().decode(fetchTauriWriteMock.mock.calls[0][0].body),
      );
      expect(params.get("bbs")).toBe("software");
      expect(params.has("key")).toBe(false);
      expect(params.has("subject")).toBe(true);

      await waitFor(() => expect(onCreated).toHaveBeenCalledWith(createdThread));
      // 立てたスレを一覧にも出すため、板のタブを取り直す。
      expect(dispatchMock).toHaveBeenCalledWith(expect.objectContaining({ tabId: "board-tab" }));
      // スレ立てはまだないスレへの自分レス照合を配信しない。
      expect(notifyThreadWriteCompleted).not.toHaveBeenCalled();
    });

    it("タイトルが空なら送信できない", () => {
      const { result } = renderHook(() =>
        useWrite(BOARD_URL, { threadCreate: { subject: " ", onCreated: vi.fn() } }),
      );
      act(() => result.current.setMessage("本文"));
      expect(result.current.canSubmit).toBe(false);
    });
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it.each([
    { hostname: HOSTNAME.EDDIBB, mail: "#0123456789abcdef", excludedCookies: ["edge-token"] },
    { hostname: HOSTNAME.EDDIBB, mail: "sage", excludedCookies: [] },
    { hostname: "example.com", mail: "#0123456789abcdef", excludedCookies: [] },
  ])(
    "$hostnameのメール欄$mailに応じて認証Cookieの除外を指定する",
    async ({ hostname, mail, excludedCookies }) => {
      vi.useFakeTimers();
      const threadUrl = new URL(THREAD_URL);
      threadUrl.hostname = hostname;
      fetchTauriWriteMock.mockResolvedValue({
        status: 200,
        headers: {},
        url: new URL("/test/bbs.cgi", threadUrl).href,
        body: "<html><head><title>書きこみました</title></head></html>",
      });
      const { result } = renderHook(() => useWrite(threadUrl.href));
      act(() => {
        result.current.setMail(mail);
        result.current.setMessage("投稿本文");
      });
      await act(async () => result.current.submit());
      expect(fetchTauriWriteMock).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ excludedCookies }),
      );
      const body = new TextDecoder().decode(fetchTauriWriteMock.mock.calls[0][0].body);
      expect(new URLSearchParams(body).get("mail")).toBe(mail);
      await act(async () => vi.runAllTimersAsync());
    },
  );

  it("書き込み成功の表示中も新しい本文をすぐ送信できる", async () => {
    vi.useFakeTimers();
    fetchTauriWriteMock.mockResolvedValue({
      status: 200,
      headers: {},
      url: "https://example.com/test/bbs.cgi",
      body: "<html><head><title>書きこみました</title></head></html>",
    });
    const { result } = renderHook(() => useWrite(THREAD_URL));
    act(() => result.current.setMessage("最初の投稿"));
    await act(async () => result.current.submit());
    expect(result.current.status).toBe("success");
    expect(result.current.canSubmit).toBe(false);
    act(() => result.current.setMessage("次の投稿"));
    expect(result.current.canSubmit).toBe(true);
    await act(async () => result.current.submit());
    expect(fetchTauriWriteMock).toHaveBeenCalledTimes(2);
    expect(result.current.status).toBe("success");
    await act(async () => vi.runAllTimersAsync());
  });

  it("自分レス照合用の成功通知は再取得の5秒待機より前に一度だけ配信する", async () => {
    vi.useFakeTimers();
    vi.mocked(resolveWriteSuccessDelayMs).mockReturnValue(5000);
    fetchTauriWriteMock.mockResolvedValue({
      status: 200,
      headers: {},
      url: "https://example.com/test/bbs.cgi",
      body: "<html><head><title>書きこみました</title></head></html>",
    });
    const { result } = renderHook(() => useWrite(THREAD_URL));
    act(() => result.current.setMessage("投稿本文"));
    await act(async () => result.current.submit());
    expect(result.current.status).toBe("success");
    expect(notifyThreadWriteCompleted).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        threadUrl: THREAD_URL,
        message: "投稿本文",
      }),
    );
    expect(dispatchMock).not.toHaveBeenCalled();
    await act(async () => vi.advanceTimersByTimeAsync(5000));
    expect(dispatchMock).toHaveBeenCalledExactlyOnceWith({
      type: "RELOAD",
      onlyPageType: "thread",
    });
    expect(notifyThreadWriteCompleted).toHaveBeenCalledTimes(1);
  });

  it.each([
    { label: "X-Resnumだけなら", headers: { "x-resnum": "42" }, expected: 42 },
    {
      label: "X-PostPlaceが投稿したスレなら",
      headers: { "x-resnum": "42", "x-postplace": "software/1" },
      expected: 42,
    },
    {
      label: "X-PostPlaceが次スレなら使わず",
      headers: { "x-resnum": "42", "x-postplace": "software/2" },
      expected: undefined,
    },
    { label: "数字でなければ使わず", headers: { "x-resnum": "abc" }, expected: undefined },
  ])("$label自分レス照合へレス番号$expectedを渡す", async ({ headers, expected }) => {
    vi.useFakeTimers();
    fetchTauriWriteMock.mockResolvedValue({
      status: 200,
      headers,
      url: "https://example.com/test/bbs.cgi",
      body: "<html><head><title>書きこみました</title></head></html>",
    });
    const { result } = renderHook(() => useWrite(THREAD_URL));
    act(() => result.current.setMessage("草"));
    await act(async () => result.current.submit());
    expect(vi.mocked(notifyThreadWriteCompleted).mock.calls[0]?.[0].resNum).toBe(expected);
    await act(async () => vi.runAllTimersAsync());
  });

  it("postMessage由来のエラー本文をstatusTextへ設定する", () => {
    const { result } = renderHook(() => useWrite(THREAD_URL));
    const errorMessage = "ERROR: 投稿内容を確認してください";

    act(() => {
      window.dispatchEvent(
        new MessageEvent("message", {
          data: { type: "error", message: errorMessage },
        }),
      );
    });

    expect(result.current.status).toBe("error");
    expect(result.current.statusText).toBe(`書き込み失敗: ${errorMessage}`);
  });

  it("postMessageの空エラーには既定の本文を設定する", () => {
    const { result } = renderHook(() => useWrite(THREAD_URL));

    act(() => {
      window.dispatchEvent(
        new MessageEvent("message", {
          data: { type: "error", message: "" },
        }),
      );
    });

    expect(result.current.status).toBe("error");
    expect(result.current.statusText).toBe("書き込みに失敗しました");
  });

  it("拡張版の認証通知を認証ダイアログの案内へ反映する", () => {
    const { result } = renderHook(() => useWrite(THREAD_URL));
    act(() => {
      window.dispatchEvent(
        new MessageEvent("message", {
          data: { type: "auth-code", code: "123456", url: "https://example.com/auth-code" },
        }),
      );
    });
    expect(result.current.status).toBe("error");
    expect(result.current.authCode).toBe("123456");
    expect(result.current.authCodeUrl).toBe("https://example.com/auth-code");
  });

  it("別サイトを案内する認証通知はエラーにする", () => {
    const { result } = renderHook(() => useWrite(THREAD_URL));
    act(() => {
      window.dispatchEvent(
        new MessageEvent("message", {
          data: { type: "auth-code", code: "123456", url: "https://other.example.com/auth-code" },
        }),
      );
    });
    expect(result.current.status).toBe("error");
    expect(result.current.authCode).toBeNull();
    expect(result.current.authCodeUrl).toBeNull();
  });

  it("postMessageの長文エラーを省略せず保持する", () => {
    const { result } = renderHook(() => useWrite(THREAD_URL));
    const errorMessage = "長いエラー内容\n".repeat(200);

    act(() => {
      window.dispatchEvent(
        new MessageEvent("message", {
          data: { type: "error", message: errorMessage },
        }),
      );
    });

    expect(result.current.statusText).toBe(`書き込み失敗: ${errorMessage}`);
  });

  it("投稿先を切り替えたら旧スレの書き込み状態を引き継がない", () => {
    let threadUrl = THREAD_URL;
    const { result, rerender } = renderHook(() => useWrite(threadUrl));

    act(() => {
      window.dispatchEvent(
        new MessageEvent("message", {
          data: { type: "error", message: "旧スレの投稿エラー" },
        }),
      );
    });
    expect(result.current.status).toBe("error");

    threadUrl = NEXT_THREAD_URL;
    rerender();

    expect(result.current.status).toBe("idle");
    expect(result.current.statusText).toBe("");
  });

  describe("次スレ・本流スレへの移動", () => {
    const FOLLOW = { fromThreadUrl: THREAD_URL, toThreadUrl: NEXT_THREAD_URL };
    const RATE_LIMITED = { status: 429, headers: {}, url: "https://example.com/", body: "" };
    const SUCCESS = {
      status: 200,
      headers: {},
      url: "https://example.com/test/bbs.cgi",
      body: "<html><head><title>書きこみました</title></head></html>",
    };

    interface Props {
      threadUrl: string;
      lastFollow: typeof FOLLOW | null;
      draft?: string;
      onDraftChange?: (message: string) => void;
    }

    function renderWrite() {
      return renderHook(({ threadUrl, ...options }: Props) => useWrite(threadUrl, options), {
        initialProps: { threadUrl: THREAD_URL, lastFollow: null } as Props,
      });
    }

    it("失敗の表示と本文を残し、そのまま移動先へ送り直せる", async () => {
      vi.useFakeTimers();
      fetchTauriWriteMock.mockResolvedValueOnce(RATE_LIMITED).mockResolvedValueOnce(SUCCESS);
      const { result, rerender } = renderWrite();
      act(() => result.current.setMessage("投稿本文"));
      await act(async () => result.current.submit());
      expect(result.current.status).toBe("error");

      rerender({ threadUrl: NEXT_THREAD_URL, lastFollow: FOLLOW, draft: "投稿本文" });
      expect(result.current.status).toBe("error");
      expect(result.current.statusText).toContain("アクセス制限中です");
      expect(result.current.canSubmit).toBe(true);

      await act(async () => result.current.submit());
      expect(fetchTauriWriteMock).toHaveBeenCalledTimes(2);
      const body = new TextDecoder().decode(fetchTauriWriteMock.mock.calls[1][0].body);
      expect(new URLSearchParams(body).get("key")).toBe("2");
      expect(result.current.status).toBe("success");
      await act(async () => vi.runAllTimersAsync());
    });

    it("送信中に移動しても、成功したら移動先へ移した本文を消す", async () => {
      vi.useFakeTimers();
      let respond: (response: typeof SUCCESS) => void = () => {};
      fetchTauriWriteMock.mockReturnValueOnce(new Promise((resolve) => (respond = resolve)));
      const { result, rerender } = renderWrite();
      act(() => result.current.setMessage("投稿本文"));
      act(() => void result.current.submit());

      const onDraftChange = vi.fn();
      rerender({
        threadUrl: NEXT_THREAD_URL,
        lastFollow: FOLLOW,
        draft: "投稿本文",
        onDraftChange,
      });
      expect(result.current.status).toBe("submitting");
      expect(result.current.canSubmit).toBe(false);

      await act(async () => respond(SUCCESS));
      expect(result.current.status).toBe("success");
      expect(result.current.message).toBe("");
      expect(onDraftChange).toHaveBeenCalledWith("");
      expect(notifyThreadWriteCompleted).toHaveBeenCalledWith(
        expect.objectContaining({ threadUrl: THREAD_URL }),
      );
      await act(async () => vi.runAllTimersAsync());
    });

    it("送信中に別のスレへ切り替えたら、そのスレの書きかけの本文を消さない", async () => {
      vi.useFakeTimers();
      let respond: (response: typeof SUCCESS) => void = () => {};
      fetchTauriWriteMock.mockReturnValueOnce(new Promise((resolve) => (respond = resolve)));
      const { result, rerender } = renderWrite();
      act(() => result.current.setMessage("投稿本文"));
      act(() => void result.current.submit());

      const onDraftChange = vi.fn();
      rerender({
        threadUrl: NEXT_THREAD_URL,
        lastFollow: null,
        draft: "別スレの下書き",
        onDraftChange,
      });
      await act(async () => respond(SUCCESS));
      expect(result.current.message).toBe("別スレの下書き");
      expect(onDraftChange).not.toHaveBeenCalled();
      await act(async () => vi.runAllTimersAsync());
    });

    it("同じ移動の記録が残っていても、後の手動切り替えでは状態を引き継がない", async () => {
      fetchTauriWriteMock.mockResolvedValue(RATE_LIMITED);
      const { result, rerender } = renderWrite();
      rerender({ threadUrl: NEXT_THREAD_URL, lastFollow: FOLLOW });
      rerender({ threadUrl: THREAD_URL, lastFollow: FOLLOW });
      act(() => result.current.setMessage("投稿本文"));
      await act(async () => result.current.submit());
      expect(result.current.status).toBe("error");

      rerender({ threadUrl: NEXT_THREAD_URL, lastFollow: FOLLOW });
      expect(result.current.status).toBe("idle");
    });
  });

  it("失敗の表示は本文を書き直すと消える", async () => {
    fetchTauriWriteMock.mockResolvedValue({ status: 429, headers: {}, url: "", body: "" });
    const { result } = renderHook(() => useWrite(THREAD_URL));
    act(() => result.current.setMessage("投稿本文"));
    await act(async () => result.current.submit());
    expect(result.current.status).toBe("error");

    act(() => result.current.setMessage("書き直した本文"));
    expect(result.current.status).toBe("idle");
    expect(result.current.statusText).toBe("");
    expect(result.current.message).toBe("書き直した本文");
  });

  it("投稿先を切り替えたら認証コードと認証URLを引き継がない", async () => {
    fetchTauriWriteMock.mockResolvedValueOnce({
      status: 200,
      headers: { "content-type": "text/html; charset=utf-8" },
      url: "https://example.com/test/bbs.cgi",
      body: '<html><head><meta name="error_code" content="E-Unauthenticated"><title>ＥＲＲＯＲ</title></head><body>認証コード\'332376\'を用いてください https://example.com/auth-code</body></html>',
    });
    let threadUrl = THREAD_URL;
    const { result, rerender } = renderHook(() => useWrite(threadUrl));

    act(() => result.current.setMessage("投稿本文"));
    await act(async () => result.current.submit());

    expect(result.current.authCode).toBe("332376");
    expect(result.current.authCodeUrl).toBe("https://example.com/auth-code");

    threadUrl = NEXT_THREAD_URL;
    rerender();

    expect(result.current.authCode).toBeNull();
    expect(result.current.authCodeUrl).toBeNull();
  });

  it("同じスレッドの外部下書き追加を入力欄へ反映する", () => {
    let draft = "既存の本文";
    const { result, rerender } = renderHook(() => useWrite(THREAD_URL, { draft }));

    expect(result.current.message).toBe("既存の本文");

    draft = "既存の本文\n引用レス";
    act(() => rerender());

    expect(result.current.message).toBe("既存の本文\n引用レス");
  });

  it("入力中の本文を、後から届いた同じ内容の下書きで戻さない", () => {
    let draft = "";
    const { result, rerender } = renderHook(() => useWrite(THREAD_URL, { draft }));

    act(() => result.current.setMessage("a"));
    act(() => result.current.setMessage("ab"));
    draft = "ab";
    act(() => rerender());

    expect(result.current.message).toBe("ab");
  });

  it("Tauri版は確認HTMLを表示し、同じセッションで確認フォームを再送信する", async () => {
    const action = "https://example.com/test/bbs.cgi";
    fetchTauriWriteMock
      .mockResolvedValueOnce({
        status: 200,
        headers: {},
        url: action,
        body: `<html><head><title>書き込み確認</title></head><body><form method="post" action="${action}"><input type="hidden" name="token" value="確認値"><button type="submit" name="submit" value="承諾して書き込む">承諾して書き込む</button></form></body></html>`,
      })
      .mockResolvedValueOnce({
        status: 200,
        headers: {},
        url: action,
        body: '<html><head><title>書きこみました</title><meta http-equiv="refresh" content="0"></head></html>',
      });

    const { result } = renderHook(() => useWrite(THREAD_URL));
    act(() => result.current.setMessage("本文"));
    await act(async () => {
      await result.current.submit();
    });

    expect(result.current.status).toBe("confirm");
    expect(result.current.confirmationPage?.forms).toEqual([{ id: "form-0", action }]);

    const document = new DOMParser().parseFromString(
      result.current.confirmationPage?.html ?? "",
      "text/html",
    );
    const form = document.forms[0];
    const button = form.querySelector("button");
    if (!form || !button) throw new Error("確認フォームを取得できませんでした");

    await act(async () => {
      await result.current.submitConfirmation({
        formId: "form-0",
        fields: collectWriteConfirmationFields(form, button),
      });
    });

    expect(result.current.status).toBe("success");
    expect(fetchTauriWriteMock).toHaveBeenCalledTimes(2);
    expect(fetchTauriWriteMock.mock.calls[0]?.[0]).toMatchObject({
      action,
      bootstrapUrl: THREAD_URL,
    });
    expect(fetchTauriWriteMock.mock.calls[1]?.[0]).toMatchObject({
      action,
      referer: action,
    });
  });

  it("Tauri確認レスポンスには実行不能な安全表示用HTMLを保持する", () => {
    const result = parseTauriWriteResult(
      {
        status: 200,
        headers: {},
        url: THREAD_URL.replace("read.cgi/software/1/", "bbs.cgi"),
        body: '<html><head><title>書き込み確認</title><script>alert(1)</script></head><body><form method="post" action="https://example.com/test/bbs.cgi"><button>確認</button></form></body></html>',
      },
      "https://example.com/test/bbs.cgi",
      "https://example.com/test/bbs.cgi",
      "Shift_JIS",
    );

    expect(result?.type).toBe("confirm");
    expect(result?.type === "confirm" ? result.page?.html : "").not.toContain("<script");
  });

  it("eddibbの未認証レスポンスを認証コード案内として判定する", () => {
    const result = parseTauriWriteResult(
      {
        status: 200,
        headers: { "content-type": "text/html; charset=x-sjis" },
        url: "https://example.com/test/bbs.cgi",
        body: '<html><head><meta name="error_code" content="E-Unauthenticated"><title>ＥＲＲＯＲ</title></head><body>認証コード\'332376\'を用いてください https://example.com/auth-code</body></html>',
      },
      "https://example.com/test/bbs.cgi",
      "https://example.com/test/bbs.cgi",
      "Shift_JIS",
    );

    expect(result).toEqual({
      type: "auth-code",
      code: "332376",
      url: "https://example.com/auth-code",
    });
  });
});
