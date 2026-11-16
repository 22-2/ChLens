import { useCallback, useEffect, useRef, useState } from "react";

import type { ArchiveReplayTimeline } from "../domain/archive-replay";
import { estimateCmSegments } from "../domain/cm-estimation/estimate-cm-segments";
import { extractCmPostFeatures } from "../domain/cm-estimation/post-features";
import { type CmSegment, DEFAULT_CM_ESTIMATION_PARAMS } from "../domain/cm-estimation/types";

/** 読み込んだログごとに推定し、その後の承認・却下を保持する。 */
export function useCmSegments(timeline: ArchiveReplayTimeline | undefined) {
  const [segments, setSegments] = useState<CmSegment[]>([]);
  const nextManualId = useRef(0);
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
          segment.status === "candidate" &&
          !segment.reasons.includes("missing-recovery") &&
          segment.confidence >= DEFAULT_CM_ESTIMATION_PARAMS.proposalMinConfidence
            ? { ...segment, status: "approved" }
            : segment,
        ),
      ),
    [],
  );
  return { segments, update, add, remove, approveAll };
}
