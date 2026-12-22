import "@testing-library/jest-dom/vitest";

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import type { CmDictionaryController } from "../browser/use-cm-dictionary";
import type { CmConfirmedEpisode } from "../domain/cm-estimation/series-dictionary";
import type { CmEstimationMethod, CmSegment } from "../domain/cm-estimation/types";
import { CmDictionaryPanel } from "./CmDictionaryPanel";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const episode: CmConfirmedEpisode = {
  id: "episode",
  seriesName: "架空アニメ",
  // 日本時間の2026年10月3日0時。
  startAt: Date.UTC(2026, 9, 2, 15),
  durationSeconds: 1_800,
  segments: [{ startSeconds: 695, endSeconds: 760 }],
  bursts: [],
};
const approved: CmSegment = {
  id: "approved",
  startSeconds: 695,
  endSeconds: 760,
  confidence: 1,
  reasons: ["manual"],
  status: "approved",
};
const knowledge = {
  adPhrases: new Set(["架空の広告"]),
  adOpenings: new Map<string, number>(),
  programPhrases: new Set(["決め台詞", "opすき"]),
};

function renderPanel(
  overrides: Partial<CmDictionaryController> = {},
  segments: readonly CmSegment[] = [approved],
  method: CmEstimationMethod = "evidence",
) {
  const controller: CmDictionaryController = {
    episodes: [],
    error: null,
    seriesName: "架空アニメ",
    setSeriesName: vi.fn(),
    dictionary: { episodeCount: 0 },
    previousDictionary: { episodeCount: 0 },
    recorded: null,
    record: vi.fn(async () => {}),
    remove: vi.fn(async () => {}),
    ...overrides,
  };
  render(<CmDictionaryPanel dictionary={controller} segments={segments} method={method} />);
  fireEvent.click(screen.getByText(/^作品の辞書/));
  return controller;
}

describe("作品の辞書の操作", () => {
  it("承認済みの区間だけを記録し、残っている提案の確認を促す", () => {
    const proposal: CmSegment = { ...approved, id: "proposal", status: "candidate", reasons: [] };
    const { record } = renderPanel({}, [
      approved,
      proposal,
      { ...approved, id: "rejected", status: "rejected" },
    ]);
    expect(screen.getByText(/未確認の提案が1件あります/)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "この回を確認済みとして記録（CM 1区間）" }));
    expect(record).toHaveBeenCalledWith([approved]);
  });

  it("作品名か承認済みの区間がなければ記録できない", () => {
    renderPanel({ seriesName: " " });
    expect(screen.getByRole("button", { name: /確認済みとして記録/ })).toBeDisabled();
    cleanup();
    renderPanel({}, []);
    expect(screen.getByRole("button", { name: /確認済みとして記録/ })).toBeDisabled();
  });

  it("使える回数と、推定に使っているかどうかを示す", () => {
    renderPanel({ dictionary: { episodeCount: 1, knowledge: { ...knowledge } } });
    expect(screen.getByRole("status")).toHaveTextContent("あと1回記録すると使えます");
    cleanup();
    renderPanel({ dictionary: { episodeCount: 2, knowledge } });
    expect(screen.getByText("作品の辞書（確認済み2回を使用中）")).toBeVisible();
    expect(screen.getByRole("status")).toHaveTextContent(
      "CM中の文1件・本編の文2件を推定に使っています",
    );
    cleanup();
    renderPanel({ dictionary: { episodeCount: 2, knowledge } }, [approved], "baseline");
    expect(screen.getByText("作品の辞書（未使用）")).toBeVisible();
    expect(screen.getByRole("status")).toHaveTextContent("推定方式を「改善版」にすると使います");
  });

  it("記録済みの回と違う区間になったら知らせ、記録し直せる", () => {
    renderPanel({ episodes: [episode], recorded: episode });
    expect(screen.getByText("この回は記録済みです（CM 1区間）。")).toBeVisible();
    cleanup();
    renderPanel({ episodes: [episode], recorded: episode }, [{ ...approved, endSeconds: 770 }]);
    expect(screen.getByText(/いまの承認済みの区間とは異なります/)).toBeVisible();
    expect(screen.getByRole("button", { name: "この回を記録し直す（CM 1区間）" })).toBeEnabled();
  });

  it("記録の削除は、対象を示して確認してから行う", () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    const { remove } = renderPanel({ episodes: [episode] });
    const button = screen.getByRole("button", { name: "記録を削除" });
    fireEvent.click(button);
    expect(confirm.mock.calls[0][0]).toContain("架空アニメ 2026/10/03 00:00");
    expect(remove).not.toHaveBeenCalled();
    confirm.mockReturnValue(true);
    fireEvent.click(button);
    expect(remove).toHaveBeenCalledWith("episode");
  });
});
