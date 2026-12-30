import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { useReplaySyncAnchors } from "./use-replay-sync-anchors";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("1秒移動後の同期点の記録", () => {
  it("連打の終了から5秒待って現在位置を記録し、読み直したら予約も消す", () => {
    vi.useFakeTimers();
    const position = { current: 10 };
    const played = { current: 3 };
    const run = { current: 1 };
    const { result } = renderHook(() => useReplaySyncAnchors(true, position, played, run));
    act(() => result.current.scheduleSyncAnchor());
    act(() => {
      vi.advanceTimersByTime(4000);
    });
    position.current = 12;
    act(() => result.current.scheduleSyncAnchor());
    act(() => {
      vi.advanceTimersByTime(4999);
    });
    expect(result.current.syncAnchors).toHaveLength(0);
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(result.current.syncAnchors).toEqual([
      { positionSeconds: 12, playedSeconds: 3, playbackRun: 1 },
    ]);
    act(() => result.current.scheduleSyncAnchor());
    act(() => result.current.resetSyncAnchors());
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(result.current.syncAnchors).toHaveLength(0);
  });

  it("予約を取り消すと記録せず、明示的な記録は予約と重ねない", () => {
    vi.useFakeTimers();
    const { result } = renderHook(() =>
      useReplaySyncAnchors(true, { current: 10 }, { current: 3 }, { current: 1 }),
    );
    act(() => result.current.scheduleSyncAnchor());
    act(() => result.current.cancelPendingSyncAnchor());
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(result.current.syncAnchors).toHaveLength(0);
    act(() => result.current.scheduleSyncAnchor());
    act(() => result.current.recordSyncAnchor());
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(result.current.syncAnchors).toHaveLength(1);
  });
});
