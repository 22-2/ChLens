import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createLogger } from "src/app/logger";

import type { ArchiveReplayTimeline } from "../domain/archive-replay";
import { guessJikkyoChannel } from "../domain/jikkyo-channels";
import {
  detectProgramMarkers,
  type ReplayProgramMarker,
  toReplayProgramMarkers,
} from "../domain/program-markers";
import { loadJikkyoMarkerLog } from "./jikkyo-marker-source";

const logger = createLogger("archive-replay");

const NO_MARKERS: readonly ReplayProgramMarker[] = [];
const NO_TITLES: readonly string[] = [];

interface MarkerSearch {
  /** 探したときのログ。別のログを読み込んだら、前の放送の目印を出さない。 */
  timeline: ArchiveReplayTimeline;
  status: "loading" | "done" | "error";
  markers: readonly ReplayProgramMarker[];
  message: string | null;
}

/** 同じ放送へのニコニコ実況から、番組の区切りの目印を探す。 */
export function useProgramMarkers(
  timeline: ArchiveReplayTimeline | undefined,
  threadTitles: readonly string[] = NO_TITLES,
  /** 準備の段階で分かっている局。渡すと、ログを読み込んだときに続けて目印を探す。 */
  preparedChannelId?: string,
) {
  const [selectedChannel, setSelectedChannel] = useState<{
    timeline: ArchiveReplayTimeline;
    id: string;
  } | null>(null);
  const [search, setSearch] = useState<MarkerSearch | null>(null);
  const generationRef = useRef(0);

  const guessedChannel = useMemo(() => guessJikkyoChannel(threadTitles), [threadTitles]);
  const channelId =
    selectedChannel && selectedChannel.timeline === timeline
      ? selectedChannel.id
      : (preparedChannelId ?? guessedChannel ?? "");

  const selectChannel = useCallback(
    (id: string) => {
      if (!timeline) return;
      generationRef.current += 1;
      setSelectedChannel({ timeline, id });
      // 別の局の目印を残すと、選んだ局の結果に見える。
      setSearch(null);
    },
    [timeline],
  );

  const searchMarkers = useCallback(async (timeline: ArchiveReplayTimeline, channelId: string) => {
    const generation = ++generationRef.current;
    const finish = (result: Omit<MarkerSearch, "timeline">) => {
      if (generation === generationRef.current) setSearch({ timeline, ...result });
    };
    finish({ status: "loading", markers: NO_MARKERS, message: null });
    try {
      const log = await loadJikkyoMarkerLog(channelId, timeline.startAt, timeline.endAt);
      const markers = toReplayProgramMarkers(detectProgramMarkers(log.posts), timeline);
      finish({ status: "done", markers, message: describeEmpty(log.commentCount, markers.length) });
    } catch (error) {
      logger.error("ニコニコ実況から目印を探せませんでした", error);
      finish({
        status: "error",
        markers: NO_MARKERS,
        message:
          error instanceof Error ? error.message : "ニコニコ実況の過去ログを取得できませんでした",
      });
    }
  }, []);

  const findMarkers = useCallback(async () => {
    if (timeline && channelId) await searchMarkers(timeline, channelId);
  }, [channelId, searchMarkers, timeline]);

  useEffect(() => {
    if (timeline && preparedChannelId) void searchMarkers(timeline, preparedChannelId);
  }, [preparedChannelId, searchMarkers, timeline]);

  useEffect(
    () => () => {
      generationRef.current += 1;
    },
    [],
  );

  const current = search && search.timeline === timeline ? search : null;
  return {
    channelId,
    selectChannel,
    findMarkers,
    status: current?.status ?? "idle",
    markers: current?.markers ?? NO_MARKERS,
    message: current?.message ?? null,
  } as const;
}

export type ProgramMarkersController = ReturnType<typeof useProgramMarkers>;

function describeEmpty(commentCount: number, markerCount: number): string | null {
  if (markerCount > 0) return null;
  return commentCount === 0
    ? "この時間のニコニコ実況にはコメントがありません。放送局と開始日時を確認してください。"
    : `ニコニコ実況のコメント${commentCount}件に、目印になる書き込みはありませんでした。`;
}
