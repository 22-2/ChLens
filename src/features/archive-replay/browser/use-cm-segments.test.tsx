import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vite-plus/test";

import type { ArchiveReplayTimeline } from "../domain/archive-replay";
import { useCmSegments } from "./use-cm-segments";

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
