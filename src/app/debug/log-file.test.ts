import { recordDebugEvent, resetDebugLogForTest } from "src/app/debug/debug-log";
import { clearLogFile, installLogFile, redactUrls } from "src/app/debug/log-file";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const mocks = vi.hoisted(() => ({ invoke: vi.fn(), isTauri: vi.fn(() => true) }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke }));
vi.mock("src/app/platform/runtime", () => ({ isTauriRuntime: mocks.isTauri }));

const APP_ORIGIN = "http://tauri.localhost";
let stop: () => void = () => undefined;

function writtenEntries(): Record<string, unknown>[] {
  return mocks.invoke.mock.calls
    .filter(([command]) => command === "append_debug_log_file")
    .flatMap(([, { lines }]) => (lines as string[]).map((line) => JSON.parse(line)));
}

beforeEach(() => {
  vi.useFakeTimers();
  mocks.invoke.mockReset().mockResolvedValue(undefined);
  mocks.isTauri.mockReturnValue(true);
});

afterEach(() => {
  stop();
  stop = () => undefined;
  resetDebugLogForTest();
  vi.useRealTimers();
});

describe("ログファイル", () => {
  it("自動更新とコメント実況の出来事だけをまとめて書き、他の出来事は書かない", async () => {
    stop = installLogFile();
    recordDebugEvent("tabs", "ホイールを無視しました");
    recordDebugEvent("auto-refresh", "自動更新を停止します", {
      pageKey: "thread:https://example.com/test/read.cgi/board/1234567890/",
      reason: "新着が止まったため自動更新を停止しました",
    });
    recordDebugEvent("comment-overlay", "実況を再開します", {
      targetThreadUrl: "https://example.com/test/read.cgi/board/1234567890/",
    });
    expect(mocks.invoke).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2_000);

    expect(writtenEntries()).toEqual([
      expect.objectContaining({
        at: expect.stringMatching(/\+09:00$/),
        category: "auto-refresh",
        message: "自動更新を停止します",
        data: {
          pageKey: "thread:https://example.com/…",
          reason: "新着が止まったため自動更新を停止しました",
        },
      }),
      expect.objectContaining({
        category: "comment-overlay",
        message: "実況を再開します",
        data: { targetThreadUrl: "https://example.com/…" },
      }),
    ]);
  });

  it("書き込みに失敗しても記録を止めず、警告は1回だけ出す", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    mocks.invoke.mockRejectedValue(new Error("書き込めません"));
    stop = installLogFile();
    for (const message of ["1回目", "2回目"]) {
      recordDebugEvent("auto-refresh", message);
      await vi.advanceTimersByTimeAsync(2_000);
    }
    expect(mocks.invoke).toHaveBeenCalledTimes(2);
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  it("削除では、書き込み待ちの分を先に書いてからファイルを消す", async () => {
    stop = installLogFile();
    recordDebugEvent("auto-refresh", "停止");
    await clearLogFile();
    expect(mocks.invoke.mock.calls.map(([command]) => command)).toEqual([
      "append_debug_log_file",
      "clear_debug_log_file",
    ]);
  });

  it("Tauri版以外では何もしない", async () => {
    mocks.isTauri.mockReturnValue(false);
    stop = installLogFile();
    recordDebugEvent("auto-refresh", "停止");
    await vi.advanceTimersByTimeAsync(2_000);
    await clearLogFile();
    expect(mocks.invoke).not.toHaveBeenCalled();
  });
});

describe("redactUrls", () => {
  it.each([
    ["GET https://example.com/test/dat/1.dat?a=1 失敗", "GET https://example.com/… 失敗"],
    ["https://user:pass@example.com/x", "https://example.com/…"],
    // JSONの中のエスケープや引用符を壊さない。
    [
      String.raw`{"a":"http://example.com/x\nat b"}`,
      String.raw`{"a":"http://example.com/…\nat b"}`,
    ],
    ["/view/index.html?q=https%3A%2F%2Fexample.com%2Fx&b=1", "/view/index.html?q=…&b=1"],
  ])("閲覧先のURLはホスト名だけを残す: %s", (text, expected) => {
    expect(redactUrls(text, APP_ORIGIN)).toBe(expected);
  });

  it("アプリ自身のURLは、エラーの発生位置として残す", () => {
    const stack = "at stop (http://tauri.localhost/view/index.js:12:34)";
    expect(redactUrls(stack, APP_ORIGIN)).toBe(stack);
  });
});
