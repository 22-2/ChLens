// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const getThread = vi.hoisted(() => vi.fn());
vi.mock("src/service-container", () => ({ container: { thread: { getThread } } }));

import { recordRateLimit, resetRateLimitsForTest } from "src/app/platform/rate-limit";

import { loadReplayThreads } from "./load-replay-threads";
import { createRequestPacer } from "./request-pacer";

const urlOf = (key: number, host = "example.com") =>
  `https://${host}/test/read.cgi/example/${key}/`;
const response = { num: 1, name: "名無し", mail: "", message: "投稿", date: "" };
const succeed = async (url: string) => ({ url, title: "架空の実況", res: [response] });
const limit = (url: string) => recordRateLimit(url, { status: 429, headers: {} });

const load = (
  urls: readonly string[],
  options: Partial<Parameters<typeof loadReplayThreads>[1]> = {},
) =>
  loadReplayThreads(urls, {
    signal: new AbortController().signal,
    pacer: createRequestPacer(0),
    ...options,
  });

describe("再生するスレの一括取得", () => {
  beforeEach(() => {
    getThread.mockReset();
    getThread.mockImplementation(succeed);
    resetRateLimitsForTest();
  });

  it("前のスレの応答を待ってから次を取得する", async () => {
    let active = 0;
    let maxActive = 0;
    getThread.mockImplementation(async (url: string) => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      await new Promise((resolve) => setTimeout(resolve, 1));
      active -= 1;
      return succeed(url);
    });
    const onProgress = vi.fn();
    const result = await load([urlOf(1), urlOf(2), urlOf(3)], { onProgress });
    expect(maxActive).toBe(1);
    expect(result.threads.map(({ threadUrl }) => threadUrl)).toEqual([
      urlOf(1),
      urlOf(2),
      urlOf(3),
    ]);
    expect(onProgress.mock.calls).toEqual([[1], [2], [3]]);
  });

  it("429を受けたら同じホストの残りを取得せず、別のホストは続ける", async () => {
    getThread.mockImplementation(async (url: string) => {
      if (url !== urlOf(2)) return succeed(url);
      limit(url);
      return { url, title: null, res: [], message: "スレッドの読み込みに失敗しました。" };
    });
    const other = urlOf(4, "example.org");
    const result = await load([urlOf(1), urlOf(2), urlOf(3), other]);
    expect(getThread.mock.calls.map(([url]) => url)).toEqual([urlOf(1), urlOf(2), other]);
    expect(result.threads.map(({ threadUrl }) => threadUrl)).toEqual([urlOf(1), other]);
    expect(result.rateLimited).toEqual([urlOf(2), urlOf(3)]);
    expect(result.failures).toEqual([]);
  });

  it("すでに制限中なら1件も取得しない", async () => {
    limit(urlOf(1));
    const result = await load([urlOf(1), urlOf(2)]);
    expect(getThread).not.toHaveBeenCalled();
    expect(result.rateLimited).toEqual([urlOf(1), urlOf(2)]);
  });

  it("messageだけで返る失敗を、0レスの成功として扱わない", async () => {
    getThread.mockImplementation(async (url: string) =>
      url === urlOf(1)
        ? { url, title: null, res: [], message: "失敗しました<br><b>詳細</b>" }
        : succeed(url),
    );
    const result = await load([urlOf(1), urlOf(2)]);
    expect(result.failures).toEqual([{ threadUrl: urlOf(1), message: "失敗しました\n詳細" }]);
    expect(result.threads).toHaveLength(1);
  });

  it("取得に失敗しても保存済みのログがあれば、代用したことを添えて返す", async () => {
    getThread.mockResolvedValue({
      url: urlOf(1),
      title: "架空の実況",
      res: [response],
      message: "取得できません",
    });
    const result = await load([urlOf(1)]);
    expect(result.threads[0]).toMatchObject({ staleReason: "取得できません" });
  });

  it("途中で止めたら、読めた分と未取得の分を分けて返す", async () => {
    const controller = new AbortController();
    getThread.mockImplementation(async (url: string) => {
      if (url === urlOf(2)) {
        controller.abort();
        return new Promise(() => {});
      }
      return succeed(url);
    });
    const result = await load([urlOf(1), urlOf(2), urlOf(3)], { signal: controller.signal });
    expect(result.threads).toHaveLength(1);
    expect(result.cancelled).toEqual([urlOf(2), urlOf(3)]);
    expect(getThread).toHaveBeenCalledTimes(2);
  });

  it("保存済みのログだけで済んだスレの後は間隔を空けない", async () => {
    getThread.mockImplementation(async (url: string) => ({
      ...(await succeed(url)),
      fromCache: true,
    }));
    const result = await load([urlOf(1), urlOf(2)], { pacer: createRequestPacer(60_000) });
    expect(result.threads).toHaveLength(2);
  });

  it("分かっている最終レス数をスレ取得へ渡す", async () => {
    await load([urlOf(1), urlOf(2)], { expectedResCounts: new Map([[urlOf(1), 1000]]) });
    expect(getThread.mock.calls).toEqual([
      [urlOf(1), { expectedResCount: 1000 }],
      [urlOf(2), { expectedResCount: undefined }],
    ]);
  });
});
