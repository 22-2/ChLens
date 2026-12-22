import type { CmPhraseKnowledge } from "./bin-evidence";
import type { CmTimeRange } from "./coverage";
import { type CmPhraseBurst, detectPhraseBursts } from "./phrase-bursts";
import type { CmPostFeatures } from "./types";

export interface CmEpisodeRecord {
  /** 同一作品・同一局に限って集計するための識別子。 */
  seriesKey: string;
  /** 放送日時。同じ値の記録は、分かれていても同じ1回の放送として数える。 */
  broadcastAt: number;
  posts: readonly CmPostFeatures[];
  /**
   * 利用者が映像で確認したCM区間。未確認の回は undefined にする。
   * 自動推定の結果を正解として再学習しないよう、推定結果は渡さない。
   */
  confirmedSegments?: readonly CmTimeRange[];
}

export type CmPhraseContext = "commercial" | "program" | "unconfirmed";

export interface CmPhraseProfileEntry {
  phraseKey: string;
  /** 集中が出た放送回の数。 */
  episodes: number;
  bursts: number;
  /** 集中の前後60秒の投稿数の平均。広告への反応は直後に勢いが落ちやすい。 */
  meanBefore60: number;
  meanAfter60: number;
  /**
   * 確認済み区間との位置関係で分けた、文脈ごとの放送回の数。同じ文がOPとCMに出る場合も分けて残す。
   * 1回の放送で何度集中しても1と数え、その回だけの偶然を繰り返しの根拠にしない。
   */
  contexts: Record<CmPhraseContext, number>;
  /** 同じ回で前後120秒以内に集中した別の文と、その平均の時間差（秒）。 */
  neighbors: readonly { phraseKey: string; meanDeltaSeconds: number; count: number }[];
  lastSeenAt: number;
}

const NEIGHBOR_SECONDS = 120;

/** 放送回ごとの定型文の集中を集計する。同一作品・同一局の回だけを渡す。 */
export function buildPhraseProfile(
  episodes: readonly CmEpisodeRecord[],
): Map<string, CmPhraseProfileEntry> {
  const seriesKeys = new Set(episodes.map((episode) => episode.seriesKey));
  if (seriesKeys.size > 1) {
    // 別作品・別局の広告は順序も内容も違うため、混ぜると誤った手掛かりになる。
    throw new RangeError("過去回の集計は同一作品・同一局の回に限ってください");
  }
  const profile = new Map<string, CmPhraseProfileEntry & { totals: Totals }>();
  for (const episode of episodes) {
    const bursts = detectPhraseBursts(episode.posts);
    for (const burst of bursts) {
      const entry = profile.get(burst.phraseKey) ?? createEntry(burst.phraseKey);
      entry.totals.broadcasts.add(episode.broadcastAt);
      entry.bursts++;
      entry.totals.before += countBetween(
        episode.posts,
        burst.firstSeconds - 60,
        burst.firstSeconds,
      );
      entry.totals.after += countBetween(
        episode.posts,
        burst.firstSeconds,
        burst.firstSeconds + 60,
      );
      entry.totals.contexts[contextOf(burst, episode.confirmedSegments)].add(episode.broadcastAt);
      entry.lastSeenAt = Math.max(entry.lastSeenAt, episode.broadcastAt);
      for (const other of bursts) {
        const delta = other.firstSeconds - burst.firstSeconds;
        if (other === burst || other.phraseKey === burst.phraseKey) continue;
        if (Math.abs(delta) > NEIGHBOR_SECONDS) continue;
        const neighbor = entry.totals.neighbors.get(other.phraseKey) ?? { sum: 0, count: 0 };
        neighbor.sum += delta;
        neighbor.count++;
        entry.totals.neighbors.set(other.phraseKey, neighbor);
      }
      profile.set(burst.phraseKey, entry);
    }
  }
  return new Map(
    [...profile].map(([key, { totals, ...entry }]) => [
      key,
      {
        ...entry,
        episodes: totals.broadcasts.size,
        contexts: {
          commercial: totals.contexts.commercial.size,
          program: totals.contexts.program.size,
          unconfirmed: totals.contexts.unconfirmed.size,
        },
        meanBefore60: totals.before / entry.bursts,
        meanAfter60: totals.after / entry.bursts,
        neighbors: [...totals.neighbors]
          .map(([phraseKey, { sum, count }]) => ({
            phraseKey,
            meanDeltaSeconds: sum / count,
            count,
          }))
          .sort((a, b) => b.count - a.count),
      },
    ]),
  );
}

export interface CmPhraseKnowledgeParams {
  /** 同じ文脈を、別々の放送でこの回数以上確認できた文だけを手掛かりにする。 */
  minConfirmed: number;
}

/**
 * 別々の放送の確認済みの区間で、一貫して同じ文脈に出た文だけを、推定の手掛かりとして渡す。
 * OPとCMの両方に出る文は文脈で意味が変わるため、どちらにも入れず単話の根拠に任せる。
 * 未確認の反復は弱い手掛かりに留め、ここでは使わない。
 */
export function toPhraseKnowledge(
  profile: ReadonlyMap<string, CmPhraseProfileEntry>,
  params: CmPhraseKnowledgeParams = { minConfirmed: 2 },
): CmPhraseKnowledge {
  const adPhrases = new Set<string>();
  const programPhrases = new Set<string>();
  for (const entry of profile.values()) {
    const { commercial, program } = entry.contexts;
    if (commercial >= params.minConfirmed && program === 0) adPhrases.add(entry.phraseKey);
    if (program >= params.minConfirmed && commercial === 0) programPhrases.add(entry.phraseKey);
  }
  return { adPhrases, programPhrases };
}

interface Totals {
  /** 集中が出た放送の日時。 */
  broadcasts: Set<number>;
  /** 文脈ごとの、集中が出た放送の日時。 */
  contexts: Record<CmPhraseContext, Set<number>>;
  before: number;
  after: number;
  neighbors: Map<string, { sum: number; count: number }>;
}

function createEntry(phraseKey: string): CmPhraseProfileEntry & { totals: Totals } {
  return {
    phraseKey,
    episodes: 0,
    bursts: 0,
    meanBefore60: 0,
    meanAfter60: 0,
    contexts: { commercial: 0, program: 0, unconfirmed: 0 },
    neighbors: [],
    lastSeenAt: Number.NEGATIVE_INFINITY,
    totals: {
      broadcasts: new Set(),
      contexts: { commercial: new Set(), program: new Set(), unconfirmed: new Set() },
      before: 0,
      after: 0,
      neighbors: new Map(),
    },
  };
}

function contextOf(
  burst: CmPhraseBurst,
  confirmed: readonly CmTimeRange[] | undefined,
): CmPhraseContext {
  if (!confirmed) return "unconfirmed";
  // 反応はCM枠の終わり際にも遅れて届くため、区間の終了から10秒後までをCM中とみなす。
  const inside = confirmed.some(
    (range) =>
      range.startSeconds <= burst.firstSeconds && burst.firstSeconds < range.endSeconds + 10,
  );
  return inside ? "commercial" : "program";
}

function countBetween(posts: readonly CmPostFeatures[], from: number, to: number): number {
  return posts.filter((post) => post.offsetSeconds >= from && post.offsetSeconds < to).length;
}
