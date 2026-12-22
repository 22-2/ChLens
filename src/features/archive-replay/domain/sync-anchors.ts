import type { CmTotalConstraint } from "./cm-estimation/types";

export interface CmSyncAnchor {
  positionSeconds: number;
  playedSeconds: number;
  playbackRun: number;
}

/** 一時停止をまたがない隣接点だけから、シークによって増えた時間をCM合計とする。 */
export function constraintsFromSyncAnchors(
  anchors: readonly CmSyncAnchor[],
  toleranceSeconds = 10,
) {
  const constraints: CmTotalConstraint[] = [];
  const invalidPairs: number[] = [];
  for (let index = 1; index < anchors.length; index++) {
    const previous = anchors[index - 1];
    const current = anchors[index];
    if (previous.playbackRun !== current.playbackRun) continue;
    const span = current.positionSeconds - previous.positionSeconds;
    const played = current.playedSeconds - previous.playedSeconds;
    const total = span - played;
    if (
      ![span, played, total, previous.positionSeconds, current.positionSeconds].every(
        Number.isFinite,
      ) ||
      previous.positionSeconds < 0 ||
      span <= 0 ||
      played < 0 ||
      total < 0 ||
      total > span
    ) {
      invalidPairs.push(index);
      continue;
    }
    constraints.push({
      fromSeconds: previous.positionSeconds,
      toSeconds: current.positionSeconds,
      totalCmSeconds: total,
      toleranceSeconds,
      source: "sync-anchors",
    });
  }
  return { constraints, invalidPairs };
}
