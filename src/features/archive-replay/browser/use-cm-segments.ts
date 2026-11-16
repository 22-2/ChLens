import { useCallback, useEffect, useState } from "react";

import type { ArchiveReplayTimeline } from "../domain/archive-replay";
import { estimateCmSegments } from "../domain/cm-estimation/estimate-cm-segments";
import { extractCmPostFeatures } from "../domain/cm-estimation/post-features";
import type { CmSegment } from "../domain/cm-estimation/types";

/** 読み込んだログごとに推定し、その後の承認・却下を保持する。 */
export function useCmSegments(timeline: ArchiveReplayTimeline | undefined) {
  const [segments, setSegments] = useState<CmSegment[]>([]);
  useEffect(() => {
    setSegments(
      timeline
        ? estimateCmSegments(
            timeline.comments.map((comment) =>
              extractCmPostFeatures(comment.replayOffsetSeconds, comment.text),
            ),
            timeline.durationSeconds,
          )
        : [],
    );
  }, [timeline]);
  const update = useCallback(
    (id: string, changes: Partial<Pick<CmSegment, "status" | "startSeconds" | "endSeconds">>) => {
      setSegments((current) =>
        current.map((segment) => (segment.id === id ? { ...segment, ...changes } : segment)),
      );
    },
    [],
  );
  return { segments, update };
}
