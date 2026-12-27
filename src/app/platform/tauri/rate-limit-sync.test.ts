// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const mocks = vi.hoisted(() => ({
  emit: vi.fn(),
  emitTo: vi.fn(),
  listen: vi.fn(),
  isTauri: vi.fn(() => true),
}));
vi.mock("@tauri-apps/api/event", () => ({
  emit: mocks.emit,
  emitTo: mocks.emitTo,
  listen: mocks.listen,
}));
vi.mock("src/app/platform/runtime", () => ({ isTauriRuntime: mocks.isTauri }));

import {
  isRateLimited,
  recordRateLimit,
  resetRateLimitsForTest,
} from "src/app/platform/rate-limit";
import { startRateLimitSync } from "src/app/platform/tauri/rate-limit-sync";

const URL_A = "https://example.com/test/bbs.cgi";
const NOW = Date.parse("2026-01-01T00:00:00Z");

describe("アクセス制限の窓間共有", () => {
  let receive: (payload: unknown) => void;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    vi.clearAllMocks();
    resetRateLimitsForTest();
    mocks.isTauri.mockReturnValue(true);
    mocks.emit.mockResolvedValue(undefined);
    mocks.listen.mockImplementation(async (_name, callback) => {
      receive = (payload) => callback({ payload });
      return () => {};
    });
  });
  afterEach(() => vi.useRealTimers());

  it("この窓で受けた429を全ての窓へ知らせる", async () => {
    await startRateLimitSync();
    recordRateLimit(URL_A, { status: 429, headers: { "retry-after": "20" } });
    expect(mocks.emit).toHaveBeenCalledExactlyOnceWith("chlens://rate-limit", {
      host: "example.com",
      until: NOW + 20_000,
    });
  });

  it("他の窓から届いた制限を反映し、送り返さない", async () => {
    await startRateLimitSync();
    receive({ host: "example.com", until: NOW + 20_000 });
    expect(isRateLimited(URL_A)).toBe(true);
    expect(mocks.emit).not.toHaveBeenCalled();
    vi.advanceTimersByTime(20_000);
    expect(isRateLimited(URL_A)).toBe(false);
  });

  it("Tauri以外では通知を使わない", async () => {
    mocks.isTauri.mockReturnValue(false);
    await startRateLimitSync();
    recordRateLimit(URL_A, { status: 429, headers: {} });
    expect(mocks.listen).not.toHaveBeenCalled();
    expect(mocks.emit).not.toHaveBeenCalled();
  });
});
