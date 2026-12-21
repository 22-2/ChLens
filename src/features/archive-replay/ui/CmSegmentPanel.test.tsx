import "@testing-library/jest-dom/vitest";

import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import type { ArchiveReplayTimelineComment } from "../domain/archive-replay";
import type { CmSegment } from "../domain/cm-estimation/types";
import { CmSegmentPanel } from "./CmSegmentPanel";

afterEach(cleanup);

describe("CM候補の編集", () => {
  it("根拠が弱い候補を区別し、必要なら個別に確認して承認できる", () => {
    const update = vi.fn();
    const approveAll = vi.fn();
    const base: CmSegment = {
      id: "strong",
      startSeconds: 10,
      endSeconds: 25,
      confidence: 0.65,
      reasons: ["cue-cm"],
      status: "candidate",
    };
    const segments: CmSegment[] = [
      base,
      { ...base, id: "weak", startSeconds: 30, endSeconds: 45, confidence: 0.2 },
      {
        ...base,
        id: "unfinished",
        startSeconds: 50,
        endSeconds: 65,
        reasons: ["missing-recovery"],
      },
      {
        ...base,
        id: "approved",
        startSeconds: 70,
        endSeconds: 85,
        confidence: 0.2,
        status: "approved",
      },
    ];
    render(
      <CmSegmentPanel
        duration={120}
        position={0}
        segments={segments}
        comments={[]}
        update={update}
        add={vi.fn()}
        remove={vi.fn()}
        approveAll={approveAll}
      />,
    );
    fireEvent.click(screen.getByText("CM候補（全4件：提案1件・参考2件）"));
    expect(screen.getByText(/提案候補 1件 \/ 参考候補 2件/)).toBeVisible();
    expect(screen.getByText(/00:10〜00:25/)).toBeVisible();
    expect(screen.getByText(/01:10〜01:25/)).toBeVisible();
    expect(screen.getByText(/00:30〜00:45/)).not.toBeVisible();
    fireEvent.change(screen.getByLabelText("配信版の長さ（分:秒）"), { target: { value: "1:00" } });
    expect(screen.getByText(/CM合計との差 0秒（参考候補を含む）/)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "提案候補をまとめて承認" }));
    expect(approveAll).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("button", { name: "参考候補を表示（2件）" }));
    const weakRow = screen.getByText(/00:30〜00:45/).closest("li");
    expect(weakRow).toBeVisible();
    fireEvent.click(within(weakRow!).getByRole("button", { name: "承認" }));
    expect(update).toHaveBeenCalledWith("weak", { status: "approved" });
    expect(screen.getByText(/00:50〜01:05/)).toBeVisible();
  });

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
    fireEvent.click(screen.getByText("CM候補（全1件：提案1件・参考0件）"));
    fireEvent.change(screen.getByLabelText("配信版の長さ（分:秒）"), { target: { value: "1:40" } });
    expect(screen.getByText(/CM合計との差 0秒/)).toBeInTheDocument();
    fireEvent.click(screen.getByText("周辺を見る"));
    fireEvent.click(screen.getByRole("button", { name: /CM入り/ }));
    expect(update).toHaveBeenCalledWith("a", { startSeconds: 12 });
  });
});

describe("CM候補の根拠", () => {
  it("周辺を見ると開始・終了の根拠と開始不明などの注意を確認できる", () => {
    render(
      <CmSegmentPanel
        duration={600}
        position={0}
        segments={[
          {
            id: "evidence",
            startSeconds: 100,
            endSeconds: 160,
            confidence: 0.2,
            reasons: ["end:surge", "missing-start"],
            status: "approved",
          },
        ]}
        comments={[]}
        update={vi.fn()}
        add={vi.fn()}
        remove={vi.fn()}
        approveAll={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByText(/^CM候補/));
    fireEvent.click(screen.getByText("周辺を見る"));
    expect(screen.getByText("レスの急増")).toBeVisible();
    expect(screen.getByText("開始不明")).toBeVisible();
  });

  it("推定方式を切り替えられる", () => {
    const setMethod = vi.fn();
    render(
      <CmSegmentPanel
        duration={600}
        position={0}
        segments={[]}
        method="baseline"
        setMethod={setMethod}
        comments={[]}
        update={vi.fn()}
        add={vi.fn()}
        remove={vi.fn()}
        approveAll={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByText(/^CM候補/));
    fireEvent.change(screen.getByLabelText("推定方式"), { target: { value: "evidence" } });
    expect(setMethod).toHaveBeenCalledWith("evidence");
  });
});
