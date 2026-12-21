import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type { ArchiveReplayTimeline } from "../domain/archive-replay";
import type { CmPhraseKnowledge } from "../domain/cm-estimation/bin-evidence";
import { binCmPosts } from "../domain/cm-estimation/binning";
import { estimateCmSegments } from "../domain/cm-estimation/estimate-cm-segments";
import { estimateCmSegmentsWithEvidence } from "../domain/cm-estimation/estimate-with-evidence";
import { extractCmPostFeatures } from "../domain/cm-estimation/post-features";
import { createStreamLengthConstraint } from "../domain/cm-estimation/total-check";
import {
  type CmEstimationMethod,
  type CmPostFeatures,
  type CmSegment,
  type CmTotalConstraint,
  DEFAULT_CM_ESTIMATION_PARAMS,
} from "../domain/cm-estimation/types";
import { isCmProposalCandidate } from "../domain/cm-proposal";

export interface UseCmSegmentsOptions {
  constraints?: readonly CmTotalConstraint[];
  knowledge?: CmPhraseKnowledge;
}

const EMPTY_CONSTRAINTS: readonly CmTotalConstraint[] = [];

/** 読み込んだログごとに推定し、その後の承認・却下・手動の区間は再計算しても保持する。 */
export function useCmSegments(
  timeline: ArchiveReplayTimeline | undefined,
  options: UseCmSegmentsOptions = {},
) {
  const [segments, setSegments] = useState<CmSegment[]>([]);
  const [method, setMethod] = useState<CmEstimationMethod>("baseline");
  const nextManualId = useRef(0);
  // 配信版の長さは読み込んだログごとの入力なので、別のログを読み込んだら使わない。
  const [streamLength, setStreamLength] = useState<{
    timeline: ArchiveReplayTimeline;
    seconds: number;
  } | null>(null);
  const streamSeconds =
    streamLength && streamLength.timeline === timeline ? streamLength.seconds : null;
  const setStreamSeconds = useCallback(
    (seconds: number | null) =>
      setStreamLength(seconds === null || !timeline ? null : { timeline, seconds }),
    [timeline],
  );
  const syncConstraints = options.constraints ?? EMPTY_CONSTRAINTS;
  // 確定した配信版の長さは、同期点の制約と並べて改善版の区間選択に渡す。
  // どちらもある場合は、範囲が狭く正確な同期点の制約が優先される（selection.ts）。
  const constraints = useMemo(() => {
    const stream =
      timeline && streamSeconds !== null
        ? createStreamLengthConstraint(timeline.durationSeconds, streamSeconds)
        : null;
    return stream ? [...syncConstraints, stream] : syncConstraints;
  }, [streamSeconds, syncConstraints, timeline]);
  const { knowledge } = options;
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
  // 別のログを読み込んだときだけ、前のログに対する承認・却下を捨てる。
  const loadedTimeline = useRef<ArchiveReplayTimeline | undefined>(undefined);
  useEffect(() => {
    const sameTimeline = loadedTimeline.current === timeline;
    loadedTimeline.current = timeline;
    if (!timeline) {
      setSegments([]);
      return;
    }
    setSegments((current) => {
      const kept = sameTimeline ? current.filter(isUserDecided) : [];
      const estimated = estimate(
        method,
        features,
        timeline.durationSeconds,
        kept,
        constraints,
        knowledge,
      );
      // 編集で元の時間帯が空くと、再推定で同じIDが戻る。編集中の行のIDは変えない。
      const usedIds = new Set(kept.map((segment) => segment.id));
      const fresh = estimated.map((segment) => {
        let id = segment.id;
        let suffix = 1;
        while (usedIds.has(id)) id = `${segment.id}-${suffix++}`;
        usedIds.add(id);
        return id === segment.id ? segment : { ...segment, id };
      });
      return [...kept, ...fresh].sort((a, b) => a.startSeconds - b.startSeconds);
    });
  }, [constraints, features, knowledge, method, timeline]);
  const update = useCallback(
    (id: string, changes: Partial<Pick<CmSegment, "status" | "startSeconds" | "endSeconds">>) => {
      setSegments((current) =>
        current.map((segment) => {
          if (segment.id !== id) return segment;
          const editsBoundary =
            (changes.startSeconds !== undefined && changes.startSeconds !== segment.startSeconds) ||
            (changes.endSeconds !== undefined && changes.endSeconds !== segment.endSeconds);
          return { ...segment, ...changes, ...(editsBoundary ? { userEdited: true } : {}) };
        }),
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
  return {
    segments,
    activityCounts,
    method,
    setMethod,
    streamSeconds,
    constraints,
    setStreamSeconds,
    update,
    add,
    remove,
    approveAll,
  };
}

export type CmSegmentsController = ReturnType<typeof useCmSegments>;

/** 利用者が承認・却下した区間と手動で追加した区間は、推定し直しても失わない。 */
function isUserDecided(segment: CmSegment): boolean {
  return (
    segment.status !== "candidate" ||
    segment.reasons.includes("manual") ||
    segment.userEdited === true
  );
}

function estimate(
  method: CmEstimationMethod,
  features: readonly CmPostFeatures[],
  durationSeconds: number,
  kept: readonly CmSegment[],
  constraints: readonly CmTotalConstraint[],
  knowledge: CmPhraseKnowledge | undefined,
): CmSegment[] {
  const locked = kept.filter((segment) => segment.status === "approved");
  const rejected = kept.filter((segment) => segment.status === "rejected");
  if (method === "evidence") {
    // 境界を編集しただけの未承認の候補は、合計の検算には入れず、重なる候補だけを除く。
    const edited = kept.filter((segment) => segment.status === "candidate");
    return estimateCmSegmentsWithEvidence(features, durationSeconds, {
      locked,
      edited,
      rejected,
      constraints,
      ...(knowledge ? { knowledge } : {}),
    });
  }
  // 基準版は固定区間を考慮しないため、承認・却下した区間と重なる候補を後から除く。
  return estimateCmSegments(features, durationSeconds).filter(
    (segment) => !kept.some((other) => overlaps(segment, other)),
  );
}

function overlaps(a: CmSegment, b: CmSegment): boolean {
  return a.startSeconds < b.endSeconds && b.startSeconds < a.endSeconds;
}
