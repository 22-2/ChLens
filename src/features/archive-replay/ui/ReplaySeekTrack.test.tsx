import { render, within } from "@testing-library/react";
import { describe, expect, it } from "vite-plus/test";

import type { CmSegment } from "../domain/cm-estimation/types";
import { ReplayActivityTrack } from "./ReplaySeekTrack";

function segment(id: string, status: CmSegment["status"]): CmSegment {
  return { id, startSeconds: 10, endSeconds: 40, confidence: 0.8, reasons: [], status };
}

describe("シークバーの勢いとCM区間の帯", () => {
  it("件数のある集計区間を最大件数に対する高さで描き、末尾の区間は再生時間で切る", () => {
    const { container } = render(
      <ReplayActivityTrack
        durationSeconds={12}
        binSeconds={5}
        activityCounts={[4, 0, 2]}
        segments={[]}
      />,
    );
    const bars = within(container)
      .getByTestId("replay-activity-track")
      .querySelectorAll(".archive-replay-window__activity-bar");
    expect(
      [...bars].map((bar) => [
        bar.getAttribute("x"),
        bar.getAttribute("height"),
        bar.getAttribute("width"),
      ]),
    ).toEqual([
      ["0", "1", "5"],
      ["10", "0.5", "2"],
    ]);
  });

  it("却下した区間は描かず、候補と承認済みを区別して描く", () => {
    const { container } = render(
      <ReplayActivityTrack
        durationSeconds={60}
        binSeconds={5}
        activityCounts={[]}
        segments={[segment("a", "candidate"), segment("b", "approved"), segment("c", "rejected")]}
      />,
    );
    const track = within(container).getByTestId("replay-activity-track");
    expect(track.querySelectorAll(".archive-replay-window__activity-cm")).toHaveLength(2);
    expect(track.querySelector(".archive-replay-window__activity-cm--candidate")).not.toBeNull();
    expect(track.querySelector(".archive-replay-window__activity-cm--approved")).not.toBeNull();
    expect(track.getAttribute("aria-hidden")).toBe("true");
  });
});
