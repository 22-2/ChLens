import { useCallback, useEffect, useMemo, useState } from "react";
import { createLogger } from "src/app/logger";

import type { ArchiveReplayTimeline } from "../domain/archive-replay";
import type { CmTimeRange } from "../domain/cm-estimation/coverage";
import {
  type CmConfirmedEpisode,
  type CmSeriesDictionary,
  createConfirmedEpisode,
  createSeriesDictionary,
  isSameBroadcast,
  suggestSeriesName,
  toSeriesKey,
} from "../domain/cm-estimation/series-dictionary";
import { extractTimelineCmFeatures } from "../domain/cm-estimation/timeline-features";
import { deleteCmEpisode, loadCmEpisodes, saveCmEpisode } from "./cm-episode-store";

const logger = createLogger("archive-replay");

const EMPTY_DICTIONARY: CmSeriesDictionary = { episodeCount: 0 };
const NO_TITLES: readonly string[] = [];

/**
 * 確認済みの回の記録を読み書きし、いま見ている回のための辞書を作る。
 * 記録するのは利用者が明示的に操作したときだけで、推定した候補を自動で答えにしない。
 */
export function useCmDictionary(
  timeline: ArchiveReplayTimeline | undefined,
  threadTitles: readonly string[] = NO_TITLES,
  searchQuery = "",
) {
  const [episodes, setEpisodes] = useState<readonly CmConfirmedEpisode[]>([]);
  const [error, setError] = useState<string | null>(null);
  // 作品名は読み込んだログごとの入力なので、別のログを読み込んだら使わない。
  const [seriesInput, setSeriesInput] = useState<{
    timeline: ArchiveReplayTimeline;
    name: string;
  } | null>(null);

  /** 操作の後は保存先から読み直し、画面と保存内容が食い違わないようにする。 */
  const run = useCallback(async (operation: () => Promise<void>, failure: string) => {
    try {
      await operation();
      setEpisodes(await loadCmEpisodes());
      setError(null);
    } catch (cause: unknown) {
      logger.error(failure, cause);
      setError(failure);
    }
  }, []);
  useEffect(() => {
    void run(async () => {}, "確認済みの回の記録を読めませんでした");
  }, [run]);

  const suggested = useMemo(
    () =>
      suggestSeriesName(
        threadTitles,
        episodes.map((episode) => episode.seriesName),
        searchQuery,
      ),
    [episodes, searchQuery, threadTitles],
  );
  const seriesName =
    seriesInput && seriesInput.timeline === timeline ? seriesInput.name : suggested;
  const setSeriesName = useCallback(
    (name: string) => setSeriesInput(timeline ? { timeline, name } : null),
    [timeline],
  );

  const dictionary = useMemo(
    () => (timeline ? createSeriesDictionary(episodes, seriesName, timeline) : EMPTY_DICTIONARY),
    [episodes, seriesName, timeline],
  );
  /** 書き出し用。視聴時の辞書に加え、1話から順に見た場合の辞書も同じ回で比べられるようにする。 */
  const previousDictionary = useMemo(
    () =>
      timeline
        ? createSeriesDictionary(episodes, seriesName, timeline, "previous")
        : EMPTY_DICTIONARY,
    [episodes, seriesName, timeline],
  );
  /** いま見ている回の記録。同じ作品名で記録したものだけを指す。 */
  const recorded = useMemo(() => {
    const seriesKey = toSeriesKey(seriesName);
    return timeline
      ? episodes.filter(
          (episode) =>
            toSeriesKey(episode.seriesName) === seriesKey && isSameBroadcast(episode, timeline),
        )
      : [];
  }, [episodes, seriesName, timeline]);

  const record = useCallback(
    (segments: readonly CmTimeRange[]) => {
      if (!timeline || !toSeriesKey(seriesName)) return Promise.resolve();
      const episode = createConfirmedEpisode({
        seriesName,
        broadcast: timeline,
        posts: extractTimelineCmFeatures(timeline),
        segments,
      });
      return run(async () => {
        // 先に新しい記録を保存する。古い記録の削除に失敗しても、確認した結果は失わない。
        await saveCmEpisode(episode);
        for (const old of recorded) if (old.id !== episode.id) await deleteCmEpisode(old.id);
      }, "この回の記録を保存できませんでした");
    },
    [recorded, run, seriesName, timeline],
  );
  const remove = useCallback(
    (id: string) => run(() => deleteCmEpisode(id), "確認済みの回の記録を削除できませんでした"),
    [run],
  );

  return {
    episodes,
    error,
    seriesName,
    setSeriesName,
    dictionary,
    previousDictionary,
    recorded: recorded.at(0) ?? null,
    record,
    remove,
  };
}

export type CmDictionaryController = ReturnType<typeof useCmDictionary>;
