import type { CmPhraseKnowledge } from "./bin-evidence";
import type { CmTimeRange } from "./coverage";
import {
  type CmPhraseBurst,
  detectPhraseBursts,
  findMusicRanges,
  isWithinRanges,
} from "./phrase-bursts";
import type { CmPostFeatures } from "./types";

/**
 * 1回の放送で見つけた定型文の集中。集計に要る項目だけを持ち、投稿者や元の投稿は含めない。
 * 確認済みの回はこの形で端末内に保存し、CM区間を訂正したときも元のログなしで集計し直せる。
 */
export interface CmEpisodeBurst extends Pick<
  CmPhraseBurst,
  "phraseKey" | "startSeconds" | "firstSeconds" | "cues"
> {
  /** 集中の前後60秒の投稿数。 */
  before60: number;
  after60: number;
}

export function summarizeEpisodeBursts(posts: readonly CmPostFeatures[]): CmEpisodeBurst[] {
  return detectPhraseBursts(posts).map(({ phraseKey, startSeconds, firstSeconds, cues }) => ({
    phraseKey,
    startSeconds,
    firstSeconds,
    cues,
    before60: countBetween(posts, firstSeconds - 60, firstSeconds),
    after60: countBetween(posts, firstSeconds, firstSeconds + 60),
  }));
}

export interface CmEpisodeRecord {
  /** 同一作品・同一局に限って集計するための識別子。 */
  seriesKey: string;
  /** 放送日時。同じ値の記録は、分かれていても同じ1回の放送として数える。 */
  broadcastAt: number;
  bursts: readonly CmEpisodeBurst[];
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
  /** 本編のうち、OP・EDの曲の間を除いた場面で集中した放送回の数。 */
  programOutsideMusic: number;
  /** CMの始まりから集中までの秒数。確認済みの区間で集中するたびに記録する。 */
  commercialDelays: readonly number[];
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
    const { bursts } = episode;
    const musicRanges = findMusicRanges(bursts);
    for (const burst of bursts) {
      const entry = profile.get(burst.phraseKey) ?? createEntry(burst.phraseKey);
      entry.totals.broadcasts.add(episode.broadcastAt);
      entry.bursts++;
      entry.totals.before += burst.before60;
      entry.totals.after += burst.after60;
      const segment = commercialRangeOf(burst, episode.confirmedSegments);
      const context = !episode.confirmedSegments
        ? "unconfirmed"
        : segment
          ? "commercial"
          : "program";
      entry.totals.contexts[context].add(episode.broadcastAt);
      if (segment) {
        entry.totals.commercialDelays.push(burst.firstSeconds - segment.startSeconds);
      }
      if (context === "program" && !isWithinRanges(musicRanges, burst.firstSeconds)) {
        entry.totals.programOutsideMusic.add(episode.broadcastAt);
      }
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
        programOutsideMusic: totals.programOutsideMusic.size,
        commercialDelays: totals.commercialDelays,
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
  /** CMの始まりから毎回この秒数以内に集中した文だけを、CM入りの手掛かりにする。 */
  maxOpeningDelaySeconds: number;
}

export const DEFAULT_CM_PHRASE_KNOWLEDGE_PARAMS: CmPhraseKnowledgeParams = {
  minConfirmed: 2,
  // 広告1本は15秒が多い。最初の1本への反応が遅れて届く分だけ余裕を持たせる。
  maxOpeningDelaySeconds: 20,
};

/**
 * 別々の放送の確認済みの区間で、一貫して同じ文脈に出た文だけを、推定の手掛かりとして渡す。
 * 曲の間を除く本編とCMの両方に出る文は、場面で意味が変わるため、どちらにも入れず単話の根拠に任せる。
 * OPの歌手が出る広告のように、曲とCMの両方に出る文は、曲の間かどうかを時刻で見分けられるため残す。
 * 未確認の反復は弱い手掛かりに留め、ここでは使わない。
 */
export function toPhraseKnowledge(
  profile: ReadonlyMap<string, CmPhraseProfileEntry>,
  params: CmPhraseKnowledgeParams = DEFAULT_CM_PHRASE_KNOWLEDGE_PARAMS,
): CmPhraseKnowledge {
  const adPhrases = new Set<string>();
  const adOpenings = new Map<string, number>();
  const programPhrases = new Set<string>();
  for (const entry of profile.values()) {
    const { commercial, program } = entry.contexts;
    if (commercial >= params.minConfirmed && entry.programOutsideMusic === 0) {
      adPhrases.add(entry.phraseKey);
      const delays = entry.commercialDelays;
      if (delays.every((delay) => delay <= params.maxOpeningDelaySeconds)) {
        const total = delays.reduce((sum, delay) => sum + delay, 0);
        adOpenings.set(entry.phraseKey, total / delays.length);
      }
    }
    if (program >= params.minConfirmed && commercial === 0) programPhrases.add(entry.phraseKey);
  }
  return { adPhrases, adOpenings, programPhrases };
}

interface Totals {
  /** 集中が出た放送の日時。 */
  broadcasts: Set<number>;
  /** 文脈ごとの、集中が出た放送の日時。 */
  contexts: Record<CmPhraseContext, Set<number>>;
  programOutsideMusic: Set<number>;
  commercialDelays: number[];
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
    programOutsideMusic: 0,
    commercialDelays: [],
    neighbors: [],
    lastSeenAt: Number.NEGATIVE_INFINITY,
    totals: {
      broadcasts: new Set(),
      contexts: { commercial: new Set(), program: new Set(), unconfirmed: new Set() },
      programOutsideMusic: new Set(),
      commercialDelays: [],
      before: 0,
      after: 0,
      neighbors: new Map(),
    },
  };
}

/** 集中が出た確認済みのCM区間。本編での集中と、未確認の回では undefined。 */
function commercialRangeOf(
  burst: CmEpisodeBurst,
  confirmed: readonly CmTimeRange[] | undefined,
): CmTimeRange | undefined {
  // 反応はCM枠の終わり際にも遅れて届くため、区間の終了から10秒後までをCM中とみなす。
  return confirmed?.find(
    (range) =>
      range.startSeconds <= burst.firstSeconds && burst.firstSeconds < range.endSeconds + 10,
  );
}

function countBetween(posts: readonly CmPostFeatures[], from: number, to: number): number {
  return posts.filter((post) => post.offsetSeconds >= from && post.offsetSeconds < to).length;
}
