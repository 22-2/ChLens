import { CM_CUES, type CmCue, type CmPostFeatures } from "./types";

export interface CmBin {
  startSeconds: number;
  count: number;
  cues: Record<CmCue, number>;
  anchorCount: number;
}

export function binCmPosts(
  posts: readonly CmPostFeatures[],
  durationSeconds: number,
  binSeconds: number,
): CmBin[] {
  if (
    !Number.isFinite(durationSeconds) ||
    !Number.isFinite(binSeconds) ||
    durationSeconds <= 0 ||
    binSeconds <= 0
  )
    return [];
  const bins: CmBin[] = Array.from(
    { length: Math.ceil(durationSeconds / binSeconds) },
    (_, index) => ({
      startSeconds: index * binSeconds,
      count: 0,
      cues: Object.fromEntries(CM_CUES.map((cue) => [cue, 0])) as Record<CmCue, number>,
      anchorCount: 0,
    }),
  );
  for (const post of posts) {
    if (
      !Number.isFinite(post.offsetSeconds) ||
      post.offsetSeconds < 0 ||
      post.offsetSeconds >= durationSeconds
    )
      continue;
    const bin = bins[Math.floor(post.offsetSeconds / binSeconds)];
    bin.count++;
    if (post.hasAnchor) bin.anchorCount++;
    for (const cue of new Set(post.cues)) bin.cues[cue]++;
  }
  return bins;
}
