import type { CmSegment } from "./cm-estimation/types";

/** 一覧・一括承認・再生中の提案で、同じ根拠不足の候補を除く。 */
export function isCmProposalCandidate(segment: CmSegment, minConfidence: number): boolean {
  return (
    segment.status === "candidate" &&
    segment.confidence >= minConfidence &&
    !segment.reasons.includes("missing-recovery") &&
    !segment.reasons.includes("missing-start") &&
    !segment.reasons.includes("unobserved-gap")
  );
}

export function resolveCmPlayback(
  position: number,
  syncOffset: number,
  segments: readonly CmSegment[],
  dismissed: ReadonlySet<string>,
  minConfidence: number,
) {
  const base = position - syncOffset;
  const active = segments.filter(
    (segment) => segment.startSeconds <= base && base < segment.endSeconds,
  );
  const approved = active.find((segment) => segment.status === "approved");
  const proposal = active.find(
    (segment) =>
      isCmProposalCandidate(segment, minConfidence) &&
      !dismissed.has(segment.id) &&
      // 残り5秒ちょうどでも操作する時間が足りないため提案しない。
      segment.endSeconds - base > 5,
  );
  return { proposal: approved ? undefined : proposal, skip: approved };
}

/** 現在位置までに承認された区間だけを重複なく差し引く。 */
export function getCmAdjustedElapsed(
  position: number,
  syncOffset: number,
  segments: readonly CmSegment[],
) {
  const base = Math.max(0, position - syncOffset);
  const ranges = segments
    .filter((segment) => segment.status === "approved")
    .map(
      (segment) => [Math.max(0, segment.startSeconds), Math.min(base, segment.endSeconds)] as const,
    )
    .filter(([start, end]) => start < end)
    .sort((a, b) => a[0] - b[0]);
  let previousEnd = 0;
  let excluded = 0;
  for (const [start, end] of ranges) {
    excluded += Math.max(0, end - Math.max(start, previousEnd));
    previousEnd = Math.max(previousEnd, end);
  }
  return { elapsedSeconds: Math.max(0, base - excluded), excludedSeconds: excluded };
}
