import type { CmCoverage } from "./coverage";
import { CM_CUES, type CmCue, type CmPostFeatures } from "./types";

export interface CmBin {
  startSeconds: number;
  count: number;
  cues: Record<CmCue, number>;
  anchorCount: number;
  /** 本文が短い投稿（反応的な一言）の数。 */
  shortCount: number;
  /** 手がかりごとの投稿者ID。同じIDの連投で人数を水増ししないために使う。 */
  cueAuthors: Record<CmCue, ReadonlySet<string>>;
  authors: ReadonlySet<string>;
  /** IDが不明な投稿の数。不明IDは別人とも同一人物とも数えない。 */
  unknownAuthorCount: number;
  /** 取得範囲外や判別できない空白の窓は、勢いの比較に使わない。 */
  observed: boolean;
}

/** 短い反応の目安。返信中心の雑談と、場面への一言の反応を分けるために使う。 */
const SHORT_POST_LENGTH = 12;

export function binCmPosts(
  posts: readonly CmPostFeatures[],
  durationSeconds: number,
  binSeconds: number,
  coverage?: CmCoverage,
): CmBin[] {
  if (
    !Number.isFinite(durationSeconds) ||
    !Number.isFinite(binSeconds) ||
    durationSeconds <= 0 ||
    binSeconds <= 0
  )
    return [];
  const bins = Array.from({ length: Math.ceil(durationSeconds / binSeconds) }, (_, index) => {
    const startSeconds = index * binSeconds;
    return {
      startSeconds,
      count: 0,
      cues: Object.fromEntries(CM_CUES.map((cue) => [cue, 0])) as Record<CmCue, number>,
      anchorCount: 0,
      shortCount: 0,
      cueAuthors: Object.fromEntries(CM_CUES.map((cue) => [cue, new Set<string>()])) as Record<
        CmCue,
        Set<string>
      >,
      authors: new Set<string>(),
      unknownAuthorCount: 0,
      observed: isObserved(startSeconds + binSeconds / 2, coverage),
    };
  });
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
    if (post.length <= SHORT_POST_LENGTH) bin.shortCount++;
    if (post.authorId) bin.authors.add(post.authorId);
    else bin.unknownAuthorCount++;
    for (const cue of new Set(post.cues)) {
      bin.cues[cue]++;
      if (post.authorId) bin.cueAuthors[cue].add(post.authorId);
    }
  }
  return bins;
}

function isObserved(seconds: number, coverage: CmCoverage | undefined): boolean {
  if (!coverage) return true;
  return coverage.observed.some(
    (range) => range.startSeconds <= seconds && seconds < range.endSeconds,
  );
}

/**
 * 複数の窓にまたがる手がかりを、異なるIDの人数で数える。
 * IDが不明な投稿が含まれる場合は人数を確定できないため null を返し、人数による加点を省く。
 */
export function countCueAuthors(bins: readonly CmBin[], cue: CmCue): number | null {
  const authors = new Set<string>();
  let total = 0;
  for (const bin of bins) {
    for (const author of bin.cueAuthors[cue]) authors.add(author);
    total += bin.cues[cue];
  }
  if (total === 0) return 0;
  return authors.size === 0 ? null : authors.size;
}
