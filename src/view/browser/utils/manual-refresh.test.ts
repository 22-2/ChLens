import * as runtime from "src/app/platform/runtime";
import { runManualRefresh } from "src/view/browser/utils/manual-refresh";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

describe("手動更新のクールタイム", () => {
  afterEach(() => {
    vi.runAllTimers();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it.each([
    [true, 500],
    [false, 1500],
  ])("Android判定が%sのとき%dミリ秒後に更新できる", (android, cooldown) => {
    vi.useFakeTimers();
    vi.spyOn(runtime, "isTauriAndroidBuild").mockReturnValue(android);
    const refresh = vi.fn();
    expect(runManualRefresh("cooldown-test", refresh)).toBe(true);
    vi.advanceTimersByTime(cooldown - 1);
    expect(runManualRefresh("cooldown-test", refresh)).toBe(false);
    vi.advanceTimersByTime(1);
    expect(runManualRefresh("cooldown-test", refresh)).toBe(true);
    expect(refresh).toHaveBeenCalledTimes(2);
  });
});
