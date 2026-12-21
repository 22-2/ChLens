import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type { ArchiveReplayTimeline } from "../domain/archive-replay";
import { binCmPosts } from "../domain/cm-estimation/binning";
import { estimateCmSegments } from "../domain/cm-estimation/estimate-cm-segments";
import { extractCmPostFeatures } from "../domain/cm-estimation/post-features";
import { type CmSegment, DEFAULT_CM_ESTIMATION_PARAMS } from "../domain/cm-estimation/types";
import { isCmProposalCandidate } from "../domain/cm-proposal";

/** 読み込んだログごとに推定し、その後の承認・却下を保持する。 */
export function useCmSegments(timeline: ArchiveReplayTimeline | undefined) {
  const [segments, setSegments] = useState<CmSegment[]>([]);
  const nextManualId = useRef(0);
  const features = useMemo(
    () =>
      timeline?.comments.map((comment) =>
        extractCmPostFeatures(comment.replayOffsetSeconds, comment.text, {
          authorId: comment.id,
          series: comment.sourceThreadUrl,
        }),
      ) ?? [],
    [timeline],
  );
  // シークバーの勢いの表示は、推定と同じ5秒ごとの集計で描き、推定の根拠と見比べられるようにする。
  const activityCounts = useMemo(
    () =>
      timeline
        ? binCmPosts(
            features,
            timeline.durationSeconds,
            DEFAULT_CM_ESTIMATION_PARAMS.binSeconds,
          ).map((bin) => bin.count)
        : [],
    [features, timeline],
  );
  useEffect(() => {
    setSegments(timeline ? estimateCmSegments(features, timeline.durationSeconds) : []);
  }, [features, timeline]);
  const update = useCallback(
    (id: string, changes: Partial<Pick<CmSegment, "status" | "startSeconds" | "endSeconds">>) => {
      setSegments((current) =>
        current.map((segment) => (segment.id === id ? { ...segment, ...changes } : segment)),
      );
    },
    [],
  );
  const add = useCallback((startSeconds: number, endSeconds: number) => {
    const id = `manual-${nextManualId.current++}`;
    setSegments((current) => [
      ...current,
      { id, startSeconds, endSeconds, status: "approved", confidence: 1, reasons: ["manual"] },
    ]);
  }, []);
  const remove = useCallback(
    (id: string) => setSegments((current) => current.filter((segment) => segment.id !== id)),
    [],
  );
  const approveAll = useCallback(
    () =>
      setSegments((current) =>
        current.map((segment) =>
          isCmProposalCandidate(segment, DEFAULT_CM_ESTIMATION_PARAMS.proposalMinConfidence)
            ? { ...segment, status: "approved" }
            : segment,
        ),
      ),
    [],
  );
  return { segments, activityCounts, update, add, remove, approveAll };
}
