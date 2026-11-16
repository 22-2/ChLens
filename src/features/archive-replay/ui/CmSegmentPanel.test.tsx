import "@testing-library/jest-dom/vitest";

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import type { ArchiveReplayTimelineComment } from "../domain/archive-replay";
import type { CmSegment } from "../domain/cm-estimation/types";
import { CmSegmentPanel } from "./CmSegmentPanel";

afterEach(cleanup);

describe("CM候補の編集", () => {
  it("配信時間を検算し、周辺レスから開始境界を設定する", () => {
    const update = vi.fn();
    const segment: CmSegment = {
      id: "a",
      startSeconds: 10,
      endSeconds: 30,
      confidence: 0.8,
      reasons: [],
      status: "candidate",
    };
    const comment = {
      sourceThreadUrl: "https://example.com/thread",
      responseNumber: 1,
      replayOffsetSeconds: 12,
      text: "CM入り",
    } as ArchiveReplayTimelineComment;
    render(
      <CmSegmentPanel
        duration={120}
        position={0}
        segments={[segment]}
        comments={[comment]}
        update={update}
        add={vi.fn()}
        remove={vi.fn()}
        approveAll={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByText("CM候補（1件）"));
    fireEvent.change(screen.getByLabelText("配信版の長さ（分:秒）"), { target: { value: "1:40" } });
    expect(screen.getByText(/CM合計との差 0秒/)).toBeInTheDocument();
    fireEvent.click(screen.getByText("周辺を見る"));
    fireEvent.click(screen.getByRole("button", { name: /CM入り/ }));
    expect(update).toHaveBeenCalledWith("a", { startSeconds: 12 });
  });
});
