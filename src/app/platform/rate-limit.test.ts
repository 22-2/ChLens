// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import {
  isRateLimited,
  readRetryAfterMs,
  recordRateLimit,
  resetRateLimitsForTest,
} from "./rate-limit";

const URL_A = "https://example.com/test/bbs.cgi";

describe("アクセス制限の記録", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
    resetRateLimitsForTest();
  });

  afterEach(() => vi.useRealTimers());

  it.each([
    { label: "秒数", value: "30", expected: 30_000 },
    { label: "HTTP日時", value: "Thu, 01 Jan 2026 00:00:10 GMT", expected: 10_000 },
    { label: "過去の日時", value: "Wed, 31 Dec 2025 23:59:00 GMT", expected: 0 },
    { label: "読めない値", value: "soon", expected: null },
  ])("Retry-Afterの$labelを読み取る", ({ value, expected }) => {
    expect(readRetryAfterMs({ "Retry-After": value })).toBe(expected);
  });

  it("429を受けたホストだけを、示された時間だけ制限中にする", () => {
    recordRateLimit(URL_A, { status: 429, headers: { "retry-after": "20" } });

    expect(isRateLimited("https://example.com/board/")).toBe(true);
    expect(isRateLimited("https://example.org/board/")).toBe(false);
    vi.advanceTimersByTime(20_000);
    expect(isRateLimited(URL_A)).toBe(false);
  });

  it("待ち時間が示されなければ1分だけ制限中にする", () => {
    recordRateLimit(URL_A, { status: 429, headers: {} });

    vi.advanceTimersByTime(59_999);
    expect(isRateLimited(URL_A)).toBe(true);
    vi.advanceTimersByTime(1);
    expect(isRateLimited(URL_A)).toBe(false);
  });

  it("極端に長い待ち時間は5分で打ち切り、後の短い制限で縮めない", () => {
    recordRateLimit(URL_A, { status: 429, headers: { "retry-after": "86400" } });
    recordRateLimit(URL_A, { status: 429, headers: { "retry-after": "1" } });

    vi.advanceTimersByTime(5 * 60_000 - 1);
    expect(isRateLimited(URL_A)).toBe(true);
    vi.advanceTimersByTime(1);
    expect(isRateLimited(URL_A)).toBe(false);
  });

  it("429以外の応答では制限中にしない", () => {
    recordRateLimit(URL_A, { status: 503, headers: { "retry-after": "20" } });
    expect(isRateLimited(URL_A)).toBe(false);
  });
});
