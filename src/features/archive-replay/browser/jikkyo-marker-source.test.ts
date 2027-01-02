// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const { stored, httpFetch, loggerError } = vi.hoisted(() => ({
  stored: new Map<string, unknown>(),
  httpFetch: vi.fn(),
  loggerError: vi.fn(),
}));

vi.mock("src/app/platform", () => ({
  platform: {
    http: { fetch: httpFetch },
    storage: {
      getStore: () => ({
        put: async (value: { url: string }) => {
          stored.set(value.url, value);
        },
        getAll: async () => [...stored.values()],
      }),
    },
  },
}));
vi.mock("src/app/logger", () => ({
  createLogger: () => ({ debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: loggerError }),
}));

import { recordRateLimit, resetRateLimitsForTest } from "src/app/platform/rate-limit";

import { loadJikkyoMarkerLog } from "./jikkyo-marker-source";

const startAt = Date.parse("2026-10-02T23:00:00+09:00");
const minutes = (value: number) => value * 60_000;
const chat = (seconds: number, content: string, userId = "架空の人1") => ({
  chat: {
    date: String(startAt / 1_000 + seconds),
    date_usec: "500000",
    user_id: userId,
    content,
  },
});
const respond = (packet: unknown[]) => ({ status: 200, body: JSON.stringify({ packet }) });

describe("ニコニコ実況の目印の取得", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: startAt + minutes(24 * 60) });
    stored.clear();
    httpFetch.mockReset();
    loggerError.mockReset();
    resetRateLimitsForTest();
  });
  afterEach(() => vi.useRealTimers());

  it("記号だけの書き込みを読み、本文と投稿者IDを保存しない", async () => {
    httpFetch.mockResolvedValue(
      respond([
        chat(1, "架空の感想"),
        chat(770, "Ｂ"),
        chat(771, "B", "架空の人2"),
        { chat: { date: String(startAt / 1_000), deleted: "1" } },
      ]),
    );
    const log = await loadJikkyoMarkerLog("jk8", startAt, startAt + minutes(30));
    expect(log.commentCount).toBe(3);
    expect(log.posts).toEqual([
      { symbol: "B", at: startAt + 770_500, person: 0 },
      { symbol: "B", at: startAt + 771_500, person: 1 },
    ]);
    expect(stored.size).toBe(1);
    expect(JSON.stringify([...stored.values()])).not.toMatch(/架空/);
  });

  it("保存した範囲に収まる読み直しでは通信せず、別の局では取得する", async () => {
    httpFetch.mockResolvedValue(respond([chat(770, "B")]));
    await loadJikkyoMarkerLog("jk8", startAt + minutes(1), startAt + minutes(29));
    const requested = new URL(httpFetch.mock.calls[0][0] as string);
    expect(requested.pathname).toBe("/api/kakolog/jk8");
    expect(requested.searchParams.get("starttime")).toBe(String(startAt / 1_000));
    await loadJikkyoMarkerLog("jk8", startAt, startAt + minutes(30));
    expect(httpFetch).toHaveBeenCalledTimes(1);
    await loadJikkyoMarkerLog("jk9", startAt, startAt + minutes(30));
    expect(httpFetch).toHaveBeenCalledTimes(2);
  });

  it("終わって間もない放送と、コメントのない結果は保存しない", async () => {
    httpFetch.mockResolvedValue(respond([]));
    await loadJikkyoMarkerLog("jk8", startAt, startAt + minutes(30));
    vi.setSystemTime(startAt + minutes(40));
    httpFetch.mockResolvedValue(respond([chat(770, "B")]));
    await loadJikkyoMarkerLog("jk8", startAt, startAt + minutes(30));
    expect(stored.size).toBe(0);
  });

  it("APIのエラー、HTTPエラー、形式の違う応答を失敗として伝える", async () => {
    const load = () => loadJikkyoMarkerLog("jk8", startAt, startAt + minutes(30));
    httpFetch.mockResolvedValue({ status: 200, body: '{"error":"架空の理由"}' });
    await expect(load()).rejects.toThrow("架空の理由");
    httpFetch.mockResolvedValue({ status: 500, body: "" });
    await expect(load()).rejects.toThrow("HTTP 500");
    httpFetch.mockResolvedValue({ status: 200, body: "{}" });
    await expect(load()).rejects.toThrow("応答形式");
  });

  it("アクセス制限中は通信しない", async () => {
    recordRateLimit("https://jikkyo.tsukumijima.net/", { status: 429, headers: {} });
    await expect(loadJikkyoMarkerLog("jk8", startAt, startAt + minutes(30))).rejects.toThrow(
      "アクセス制限中",
    );
    expect(httpFetch).not.toHaveBeenCalled();
  });

  it("壊れた記録はログに残して読み飛ばす", async () => {
    stored.set("broken", { url: "broken", version: 1, channelId: "jk8" });
    httpFetch.mockResolvedValue(respond([chat(770, "B")]));
    await expect(loadJikkyoMarkerLog("jk8", startAt, startAt + minutes(30))).resolves.toMatchObject(
      { commentCount: 1 },
    );
    expect(loggerError).toHaveBeenCalledTimes(1);
  });
});
