import type { CmSegment, CmTotalConstraint } from "./types";

/** 重複した区間は一度だけ数え、制約範囲からはみ出た分は含めない。 */
export function checkCmTotals(
  segments: readonly CmSegment[],
  constraints: readonly CmTotalConstraint[],
) {
  return constraints.map((constraint) => {
    const ranges = segments
      .filter((segment) => segment.status !== "rejected")
      .map(
        (segment) =>
          [
            Math.max(segment.startSeconds, constraint.fromSeconds),
            Math.min(segment.endSeconds, constraint.toSeconds),
          ] as const,
      )
      .filter(([start, end]) => start < end)
      .sort((a, b) => a[0] - b[0]);
    let end = constraint.fromSeconds;
    let segmentTotalSeconds = 0;
    for (const [start, nextEnd] of ranges) {
      segmentTotalSeconds += Math.max(0, nextEnd - Math.max(start, end));
      end = Math.max(end, nextEnd);
    }
    return {
      constraint,
      segmentTotalSeconds,
      differenceSeconds: segmentTotalSeconds - constraint.totalCmSeconds,
    };
  });
}

/** 区切りのない数字も下2桁を秒として解釈する。 */
export function parseStreamDuration(input: string): number | null {
  const value = input.trim();
  if (!value || !/^(?:\d+|\d+:\d{2}(?::\d{2})?)$/.test(value)) return null;
  const parts = value.includes(":")
    ? value.split(":")
    : [value.slice(0, -2) || "0", value.slice(-2)];
  const numbers = parts.map(Number);
  if (numbers.at(-1)! >= 60 || (numbers.length === 3 && numbers[1] >= 60)) return null;
  const seconds = numbers.reduce((total, part) => total * 60 + part, 0);
  return Number.isSafeInteger(seconds) ? seconds : null;
}

export function createStreamLengthConstraint(
  broadcastSeconds: number,
  streamSeconds: number,
  toleranceSeconds = 30,
): CmTotalConstraint | null {
  if (
    !Number.isFinite(broadcastSeconds) ||
    !Number.isFinite(streamSeconds) ||
    !Number.isFinite(toleranceSeconds) ||
    broadcastSeconds <= 0 ||
    streamSeconds < 0 ||
    streamSeconds > broadcastSeconds ||
    toleranceSeconds < 0
  )
    return null;
  return {
    fromSeconds: 0,
    toSeconds: broadcastSeconds,
    totalCmSeconds: broadcastSeconds - streamSeconds,
    toleranceSeconds,
    source: "stream-length",
  };
}
