import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import type { ArchiveReplayTimeline } from "../domain/archive-replay";
import type { CmConfirmedEpisode } from "../domain/cm-estimation/series-dictionary";

const { stored, loggerError, failNext } = vi.hoisted(() => ({
  stored: new Map<string, { id: string; startAt: number }>(),
  loggerError: vi.fn(),
  failNext: { operation: "" },
}));

vi.mock("src/app/logger", () => ({
  createLogger: () => ({ debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: loggerError }),
}));
vi.mock("./cm-episode-store", () => {
  const run = async (operation: string, action: () => unknown) => {
    if (failNext.operation === operation) {
      failNext.operation = "";
      throw new Error("保存先を開けません");
    }
    return action();
  };
  return {
    loadCmEpisodes: () =>
      run("load", () => [...stored.values()].sort((a, b) => a.startAt - b.startAt)),
    saveCmEpisode: (episode: CmConfirmedEpisode) =>
      run("save", () => stored.set(episode.id, episode)),
    deleteCmEpisode: (id: string) => run("delete", () => stored.delete(id)),
  };
});

import { useCmDictionary } from "./use-cm-dictionary";

const WEEK = 7 * 24 * 60 * 60 * 1_000;
const TITLES = ["架空アニメ #1 実況"];

/** 700秒に広告、1200秒に決め台詞を、3人が続けて書いた回。 */
function timelineOf(week: number, shiftSeconds = 0): ArchiveReplayTimeline {
  const crowd = (at: number, text: string) =>
    Array.from({ length: 3 }, (_, index) => ({
      replayOffsetSeconds: at + index - shiftSeconds,
      text,
      id: `week${week}person${index}`,
      sourceThreadUrl: "https://example.com/thread/",
    }));
  return {
    startAt: week * WEEK + shiftSeconds * 1_000,
    durationSeconds: 1_800,
    comments: [...crowd(700, "架空の広告"), ...crowd(1_200, "決め台詞")],
  } as unknown as ArchiveReplayTimeline;
}
const SEGMENTS = [{ startSeconds: 695, endSeconds: 760 }];

function renderDictionary(timeline: ArchiveReplayTimeline, titles = TITLES, query = "架空アニメ") {
  return renderHook((props) => useCmDictionary(props.timeline, props.titles, props.query), {
    initialProps: { timeline, titles, query },
  });
}

describe("作品の辞書の記録と利用", () => {
  beforeEach(() => {
    stored.clear();
    failNext.operation = "";
    loggerError.mockReset();
  });

  it("2回を記録すると別の回で使え、削除すると使わなくなる", async () => {
    const first = timelineOf(1);
    const { result, rerender } = renderDictionary(first);
    expect(result.current.seriesName).toBe("架空アニメ");
    await act(() => result.current.record(SEGMENTS));
    // 見ている回自身の答えは、その回の辞書に入れない。
    expect(result.current.recorded?.segments).toEqual(SEGMENTS);
    expect(result.current.dictionary).toEqual({ episodeCount: 0 });

    rerender({ timeline: timelineOf(3), titles: TITLES, query: "" });
    // 検索語がなくても、記録済みの作品名をスレ名から選ぶ。
    expect(result.current.seriesName).toBe("架空アニメ");
    await act(() => result.current.record(SEGMENTS));

    rerender({ timeline: timelineOf(2), titles: TITLES, query: "" });
    expect(result.current.recorded).toBeNull();
    expect(result.current.dictionary.episodeCount).toBe(2);
    expect([...result.current.dictionary.knowledge!.adPhrases]).toEqual(["架空の広告"]);
    expect(result.current.previousDictionary.episodeCount).toBe(1);

    await act(() => result.current.remove(result.current.episodes[0].id));
    expect(result.current.episodes).toHaveLength(1);
    expect(result.current.dictionary.knowledge!.adPhrases.size).toBe(0);
  });

  it("同じ放送を別の開始時刻で記録し直したら、古い記録を置き換える", async () => {
    const { result, rerender } = renderDictionary(timelineOf(1));
    await act(() => result.current.record(SEGMENTS));
    rerender({ timeline: timelineOf(1, 30), titles: TITLES, query: "" });
    expect(result.current.recorded).not.toBeNull();
    const corrected = [{ startSeconds: 660, endSeconds: 731 }];
    await act(() => result.current.record(corrected));
    expect(result.current.episodes).toHaveLength(1);
    expect(result.current.recorded?.segments).toEqual(corrected);
  });

  it("入力した作品名は、別のログを読み込んだら引き継がない", async () => {
    const { result, rerender } = renderDictionary(timelineOf(1), ["略称 #1 実況"], "");
    await waitFor(() => expect(result.current.seriesName).toBe(""));
    await act(() => result.current.record(SEGMENTS));
    expect(result.current.episodes).toEqual([]);
    act(() => result.current.setSeriesName("別の作品"));
    expect(result.current.seriesName).toBe("別の作品");
    rerender({ timeline: timelineOf(2), titles: ["略称 #2 実況"], query: "" });
    expect(result.current.seriesName).toBe("");
  });

  it("保存や読み込みの失敗を画面とログに出し、前の記録を残す", async () => {
    failNext.operation = "load";
    const { result } = renderDictionary(timelineOf(1));
    await waitFor(() => expect(result.current.error).toBe("確認済みの回の記録を読めませんでした"));
    await act(() => result.current.record(SEGMENTS));
    expect(result.current.error).toBeNull();
    failNext.operation = "delete";
    await act(() => result.current.remove(result.current.episodes[0].id));
    expect(result.current.error).toBe("確認済みの回の記録を削除できませんでした");
    expect(result.current.episodes).toHaveLength(1);
    expect(loggerError).toHaveBeenCalledTimes(2);
  });
});
