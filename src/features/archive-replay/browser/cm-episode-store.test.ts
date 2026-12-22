// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import type { CmConfirmedEpisode } from "../domain/cm-estimation/series-dictionary";

const { stored, loggerError } = vi.hoisted(() => ({
  stored: new Map<string, unknown>(),
  loggerError: vi.fn(),
}));

vi.mock("src/app/platform", () => ({
  platform: {
    storage: {
      getStore: () => ({
        put: async (value: { url: string }) => {
          stored.set(value.url, value);
        },
        delete: async (key: string) => {
          stored.delete(key);
        },
        getAll: async () => [...stored.values()],
      }),
    },
  },
}));
vi.mock("src/app/logger", () => ({
  createLogger: () => ({ debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: loggerError }),
}));

import { deleteCmEpisode, loadCmEpisodes, saveCmEpisode } from "./cm-episode-store";

const episode = (startAt: number): CmConfirmedEpisode => ({
  id: `架空あにめ:${startAt}`,
  seriesName: "架空アニメ",
  startAt,
  durationSeconds: 1_800,
  segments: [{ startSeconds: 695, endSeconds: 760 }],
  bursts: [
    {
      phraseKey: "架空の広告",
      startSeconds: 690,
      firstSeconds: 700,
      cues: [],
      before60: 80,
      after60: 12,
    },
  ],
});

describe("確認済みの回の保存", () => {
  beforeEach(() => {
    stored.clear();
    loggerError.mockReset();
  });

  it("保存した回を放送順に読み戻し、削除した回は返さない", async () => {
    await saveCmEpisode(episode(2_000));
    await saveCmEpisode(episode(1_000));
    await expect(loadCmEpisodes()).resolves.toEqual([episode(1_000), episode(2_000)]);
    await deleteCmEpisode(episode(1_000).id);
    await expect(loadCmEpisodes()).resolves.toEqual([episode(2_000)]);
  });

  it("形式の違う記録はログに残して飛ばし、ほかの記録を使えるようにする", async () => {
    await saveCmEpisode(episode(1_000));
    stored.set("broken", { url: "broken", version: 1, seriesName: "架空アニメ" });
    stored.set("future", { ...episode(3_000), url: "future", version: 2 });
    await expect(loadCmEpisodes()).resolves.toEqual([episode(1_000)]);
    expect(loggerError).toHaveBeenCalledTimes(2);
  });
});
