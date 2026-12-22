import type { CmTimeRange } from "./coverage";
import type { CmCue, CmPostFeatures } from "./types";

export interface CmPhraseBurst {
  phraseKey: string;
  /** 集中が見つかった最初の窓の先頭。 */
  startSeconds: number;
  /** 集中が続いた最後の窓の終わり。 */
  endSeconds: number;
  /** 最初の投稿の時刻。境界を秒単位で詰めるときに使う。 */
  firstSeconds: number;
  /** 集中のうち最も多かった窓の、異なるIDの人数。 */
  authorCount: number;
  postCount: number;
  /** 集中に含まれる投稿の手がかり。OP・EDへの反応かどうかの判別に使う。 */
  cues: readonly CmCue[];
  /**
   * 同じ放送回で同じ文が集中した回数。「草」「かわいい」のように何度も集中する文は
   * 特定の場面に結びつかないため、境界の根拠としては弱く扱う。
   */
  occurrences: number;
}

export interface CmPhraseBurstParams {
  windowSeconds: number;
  stepSeconds: number;
  minAuthors: number;
}

export const DEFAULT_CM_PHRASE_BURST_PARAMS: CmPhraseBurstParams = {
  windowSeconds: 15,
  stepSeconds: 5,
  minAuthors: 3,
};

/**
 * 同じ文を異なるIDが短時間に投稿した集中を探す。
 * 広告やOPへの定型の反応、台詞の復唱がこの形で現れる。窓を重ねて調べ、
 * 窓をまたいで続く同じ集中は一度だけ数える。IDが不明な投稿は人数に数えない。
 */
export function detectPhraseBursts(
  posts: readonly CmPostFeatures[],
  params: CmPhraseBurstParams = DEFAULT_CM_PHRASE_BURST_PARAMS,
): CmPhraseBurst[] {
  const byPhrase = new Map<string, CmPostFeatures[]>();
  for (const post of posts) {
    if (!post.phraseKey || !Number.isFinite(post.offsetSeconds)) continue;
    const list = byPhrase.get(post.phraseKey);
    if (list) list.push(post);
    else byPhrase.set(post.phraseKey, [post]);
  }
  const bursts: CmPhraseBurst[] = [];
  for (const [phraseKey, list] of byPhrase) {
    if (new Set(list.map((post) => post.authorId).filter(Boolean)).size < params.minAuthors) {
      continue;
    }
    list.sort((a, b) => a.offsetSeconds - b.offsetSeconds);
    const found = findBurstsOfPhrase(phraseKey, list, params);
    bursts.push(...found.map((burst) => ({ ...burst, occurrences: found.length })));
  }
  return bursts.sort((a, b) => a.startSeconds - b.startSeconds);
}

/** OP・EDは約90秒。最初の反応は曲の始まりから遅れて届くため、その分を引いた長さを曲の間とみなす。 */
const MUSIC_SECONDS = 80;

/** 「OPすき」のような反応の集中から、OP・EDの曲が流れている範囲を推測する。 */
export function findMusicRanges(
  bursts: readonly Pick<CmPhraseBurst, "startSeconds" | "firstSeconds" | "cues">[],
): CmTimeRange[] {
  return bursts
    .filter((burst) => burst.cues.includes("music"))
    .map((burst) => ({
      startSeconds: burst.startSeconds,
      endSeconds: burst.firstSeconds + MUSIC_SECONDS,
    }));
}

export function isWithinRanges(ranges: readonly CmTimeRange[], seconds: number): boolean {
  return ranges.some((range) => range.startSeconds <= seconds && seconds < range.endSeconds);
}

function findBurstsOfPhrase(
  phraseKey: string,
  sorted: readonly CmPostFeatures[],
  params: CmPhraseBurstParams,
): Omit<CmPhraseBurst, "occurrences">[] {
  const bursts: Omit<CmPhraseBurst, "occurrences">[] = [];
  let current: (Omit<CmPhraseBurst, "occurrences"> & { members: Set<CmPostFeatures> }) | undefined;
  const firstWindow =
    Math.floor(sorted[0].offsetSeconds / params.stepSeconds) * params.stepSeconds -
    params.windowSeconds +
    params.stepSeconds;
  const lastOffset = sorted.at(-1)!.offsetSeconds;
  // 刻みの窓だけでは、窓の長さに収まる集中でも境目をまたぐと人数が割れて数え漏れる。
  // 各投稿から始まる窓も調べれば、窓の長さに収まる組み合わせは必ずどれかにそろう。
  const starts = new Set(sorted.map((post) => post.offsetSeconds));
  for (let start = Math.max(0, firstWindow); start <= lastOffset; start += params.stepSeconds) {
    starts.add(start);
  }
  for (const start of [...starts].sort((a, b) => a - b)) {
    const end = start + params.windowSeconds;
    const inWindow = sorted.filter(
      (post) => post.offsetSeconds >= start && post.offsetSeconds < end,
    );
    const authors = new Set(inWindow.map((post) => post.authorId).filter(Boolean));
    if (authors.size < params.minAuthors) {
      // 窓が重なっているため、窓の長さ分途切れてから別の集中とみなす。
      if (current && start >= current.endSeconds) {
        bursts.push(finalize(current));
        current = undefined;
      }
      continue;
    }
    if (!current) {
      current = {
        phraseKey,
        startSeconds: start,
        endSeconds: end,
        firstSeconds: inWindow[0].offsetSeconds,
        authorCount: authors.size,
        postCount: 0,
        cues: [],
        members: new Set(),
      };
    }
    current.endSeconds = end;
    current.authorCount = Math.max(current.authorCount, authors.size);
    for (const post of inWindow) current.members.add(post);
  }
  if (current) bursts.push(finalize(current));
  return bursts;
}

function finalize(
  burst: Omit<CmPhraseBurst, "occurrences"> & { members: Set<CmPostFeatures> },
): Omit<CmPhraseBurst, "occurrences"> {
  const { members, ...rest } = burst;
  const posts = [...members];
  return {
    ...rest,
    firstSeconds: Math.min(...posts.map((post) => post.offsetSeconds)),
    postCount: posts.length,
    cues: [...new Set(posts.flatMap((post) => post.cues))],
  };
}
