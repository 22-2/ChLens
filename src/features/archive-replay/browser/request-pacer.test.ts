// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { createRequestPacer } from "./request-pacer";

describe("要求の間隔", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("前の要求の完了から間隔を空けて次を送る", async () => {
    const pacer = createRequestPacer(1_000);
    const startedAt: number[] = [];
    const origin = Date.now();
    const request = async () => {
      startedAt.push(Date.now() - origin);
      await new Promise((resolve) => setTimeout(resolve, 300));
    };
    const done = (async () => {
      await pacer.run(request);
      await pacer.run(request);
    })();
    await vi.advanceTimersByTimeAsync(2_000);
    await done;
    expect(startedAt).toEqual([0, 1_300]);
  });

  it("失敗した要求の後も間隔を空ける", async () => {
    const pacer = createRequestPacer(1_000);
    await expect(pacer.run(() => Promise.reject(new Error("通信失敗")))).rejects.toThrow(
      "通信失敗",
    );
    const next = vi.fn(async () => {});
    const done = pacer.run(next);
    await vi.advanceTimersByTimeAsync(999);
    expect(next).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await done;
    expect(next).toHaveBeenCalledOnce();
  });

  it("通信しなかった要求の後は待たせない", async () => {
    const pacer = createRequestPacer(1_000);
    await pacer.run(
      async () => "保存済み",
      undefined,
      () => false,
    );
    const next = vi.fn(async () => {});
    await pacer.run(next);
    expect(next).toHaveBeenCalledOnce();
  });

  it("待っている間に中止したら要求を送らない", async () => {
    const pacer = createRequestPacer(1_000);
    await pacer.run(async () => {});
    const controller = new AbortController();
    const request = vi.fn(async () => {});
    const result = pacer.run(request, controller.signal);
    const rejected = expect(result).rejects.toBe("中止");
    controller.abort("中止");
    await rejected;
    await vi.advanceTimersByTimeAsync(5_000);
    expect(request).not.toHaveBeenCalled();
  });

  it("応答待ちの間に中止したら応答を待たずに終える", async () => {
    const controller = new AbortController();
    const result = createRequestPacer(0).run(() => new Promise(() => {}), controller.signal);
    const rejected = expect(result).rejects.toBe("中止");
    controller.abort("中止");
    await rejected;
  });
});
