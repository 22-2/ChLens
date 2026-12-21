import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vite-plus/test";

import type { ArchiveReplayTimeline } from "../domain/archive-replay";
import { useCmSegments } from "./use-cm-segments";

const evidenceEstimator = vi.hoisted(() => vi.fn((..._args: unknown[]) => []));
vi.mock("../domain/cm-estimation/estimate-with-evidence", () => ({
  estimateCmSegmentsWithEvidence: evidenceEstimator,
}));

vi.mock("../domain/cm-estimation/estimate-cm-segments", () => ({
  estimateCmSegments: () => [
    {
      id: "a",
      startSeconds: 0,
      endSeconds: 20,
      confidence: 0.9,
      reasons: ["missing-recovery"],
      status: "candidate",
    },
    {
      id: "b",
      startSeconds: 30,
      endSeconds: 50,
      confidence: 0.9,
      reasons: ["cue-cm"],
      status: "candidate",
    },
  ],
}));

describe("CM候補の一括承認", () => {
  it("終了位置の根拠がない候補は確信度が高くても承認しない", async () => {
    const timeline = { comments: [], durationSeconds: 60 } as unknown as ArchiveReplayTimeline;
    const { result } = renderHook(() => useCmSegments(timeline));
    await waitFor(() => expect(result.current.segments).toHaveLength(2));
    act(() => result.current.approveAll());
    expect(result.current.segments.map((segment) => segment.status)).toEqual([
      "candidate",
      "approved",
    ]);
  });
});

describe("CM候補の再計算", () => {
  it("編集前の位置に候補が再生成されても、それぞれを独立して操作できる", async () => {
    const timeline = { comments: [], durationSeconds: 120 } as unknown as ArchiveReplayTimeline;
    const { result } = renderHook(() => useCmSegments(timeline));
    act(() => result.current.update("b", { startSeconds: 70, endSeconds: 100 }));
    act(() => result.current.setStreamSeconds(90));
    const ids = result.current.segments.map((segment) => segment.id);
    expect(new Set(ids).size).toBe(3);
    act(() => result.current.remove("b"));
    expect(result.current.segments.map((segment) => segment.startSeconds)).toEqual([0, 30]);
  });

  it("推定方式を切り替えても承認・却下・手動の区間を失わない", async () => {
    const timeline = { comments: [], durationSeconds: 60 } as unknown as ArchiveReplayTimeline;
    const { result } = renderHook(() => useCmSegments(timeline));
    await waitFor(() => expect(result.current.segments).toHaveLength(2));
    act(() => result.current.update("b", { status: "rejected" }));
    act(() => result.current.add(52, 58));
    act(() => result.current.setMethod("evidence"));
    await waitFor(() => expect(result.current.method).toBe("evidence"));
    expect(result.current.segments).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: "b", status: "rejected" }),
        expect.objectContaining({ reasons: ["manual"], status: "approved" }),
      ]),
    );
    // 却下した区間と重なる候補は再提案しない。
    expect(result.current.segments.filter((segment) => segment.id === "b")).toHaveLength(1);
  });

  it("承認前に境界を編集した候補は、推定し直しても編集した位置を保つ", async () => {
    const timeline = { comments: [], durationSeconds: 60 } as unknown as ArchiveReplayTimeline;
    const { result } = renderHook(() => useCmSegments(timeline));
    await waitFor(() => expect(result.current.segments).toHaveLength(2));
    act(() => result.current.update("b", { startSeconds: 28 }));
    act(() => result.current.setMethod("evidence"));
    await waitFor(() => expect(result.current.method).toBe("evidence"));
    const edited = result.current.segments.filter((segment) => segment.id === "b");
    expect(edited).toEqual([
      expect.objectContaining({ startSeconds: 28, status: "candidate", userEdited: true }),
    ]);
  });

  it("確定した配信版の長さを改善版の推定の制約として使い、別のログでは使わない", async () => {
    const timeline = { comments: [], durationSeconds: 1800 } as unknown as ArchiveReplayTimeline;
    const { result, rerender } = renderHook(({ current }) => useCmSegments(current), {
      initialProps: { current: timeline },
    });
    await waitFor(() => expect(result.current.segments).toHaveLength(2));
    act(() => result.current.setMethod("evidence"));
    act(() => result.current.setStreamSeconds(1440));
    expect(result.current.streamSeconds).toBe(1440);
    expect(result.current.constraints).toEqual([
      expect.objectContaining({ source: "stream-length", totalCmSeconds: 360 }),
    ]);
    await waitFor(() =>
      expect(evidenceEstimator).toHaveBeenLastCalledWith(
        [],
        1800,
        expect.objectContaining({
          constraints: [expect.objectContaining({ source: "stream-length", totalCmSeconds: 360 })],
        }),
      ),
    );
    rerender({ current: { ...timeline } as ArchiveReplayTimeline });
    expect(result.current.streamSeconds).toBeNull();
  });
});
