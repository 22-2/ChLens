import { normalizeThreadTitle } from "src/features/next-thread/domain/title-similarity";

import type { CmPhraseKnowledge } from "./bin-evidence";
import type { CmTimeRange } from "./coverage";
import {
  buildPhraseProfile,
  type CmEpisodeBurst,
  summarizeEpisodeBursts,
  toPhraseKnowledge,
} from "./phrase-profile";
import type { CmPostFeatures } from "./types";

/** 再生した放送の範囲。startAt はUTCのepoch milliseconds。 */
export interface CmBroadcastRange {
  startAt: number;
  durationSeconds: number;
}

/** 利用者がCMの位置をすべて確認した放送1回分の記録。投稿の全文、投稿者ID、スレのURLは持たない。 */
export interface CmConfirmedEpisode extends CmBroadcastRange {
  id: string;
  /** 利用者が入力した作品名。局によってCMが違うため、局が違う回は別の名前で記録する。 */
  seriesName: string;
  segments: readonly CmTimeRange[];
  bursts: readonly CmEpisodeBurst[];
}

/**
 * previous: 対象回より前に放送された回だけ。1話から順に見る場合の実力を測るために使う。
 * others: 対象回を除くすべて。視聴時に使う。
 */
export type CmDictionaryScope = "previous" | "others";

export interface CmSeriesDictionary {
  /** 集計に使った、対象回以外の放送回の数。 */
  episodeCount: number;
  /** 使える回がなければ undefined。回が足りず文がそろわない場合は、中身が空になる。 */
  knowledge?: CmPhraseKnowledge;
}

/** 全角・半角、大文字・小文字、ひらがな・カタカナ、空白の違いで辞書が分かれないようにする。 */
export function toSeriesKey(seriesName: string): string {
  return normalizeThreadTitle(seriesName);
}

/**
 * 同じ放送を指すかを、放送時間の重なりで判断する。
 * 開始日時を空欄にするか入力するかで開始時刻は変わるため、一致だけで比べると、
 * 見ている回自身の答えを辞書に入れたり、1回の放送を2回と数えたりする。
 */
export function isSameBroadcast(a: CmBroadcastRange, b: CmBroadcastRange): boolean {
  const endOf = (range: CmBroadcastRange) => range.startAt + range.durationSeconds * 1_000;
  const overlap = Math.min(endOf(a), endOf(b)) - Math.max(a.startAt, b.startAt);
  // 続けて放送された別の回が数秒重なるだけなら、別の放送として扱う。
  return overlap * 2 >= Math.min(a.durationSeconds, b.durationSeconds) * 1_000;
}

export function createConfirmedEpisode(input: {
  seriesName: string;
  broadcast: CmBroadcastRange;
  posts: readonly CmPostFeatures[];
  /** 承認済みのCM区間。ここに含めない時間は、すべて本編として扱う。 */
  segments: readonly CmTimeRange[];
}): CmConfirmedEpisode {
  const { startAt, durationSeconds } = input.broadcast;
  const seriesName = input.seriesName.trim();
  return {
    id: `${toSeriesKey(seriesName)}:${startAt}`,
    seriesName,
    startAt,
    durationSeconds,
    segments: mergeSegments(input.segments),
    bursts: summarizeEpisodeBursts(input.posts),
  };
}

/** 同じ作品の確認済みの回から辞書を作る。対象回自身は、答えを写すことになるため必ず除く。 */
export function createSeriesDictionary(
  episodes: readonly CmConfirmedEpisode[],
  seriesName: string,
  target: CmBroadcastRange,
  scope: CmDictionaryScope = "others",
): CmSeriesDictionary {
  const seriesKey = toSeriesKey(seriesName);
  if (!seriesKey) return { episodeCount: 0 };
  const used = episodes.filter(
    (episode) =>
      toSeriesKey(episode.seriesName) === seriesKey &&
      !isSameBroadcast(episode, target) &&
      (scope === "others" || episode.startAt < target.startAt),
  );
  if (used.length === 0) return { episodeCount: 0 };
  const profile = buildPhraseProfile(
    used.map(({ startAt, bursts, segments }) => ({
      seriesKey,
      broadcastAt: startAt,
      bursts,
      confirmedSegments: segments,
    })),
  );
  return { episodeCount: used.length, knowledge: toPhraseKnowledge(profile) };
}

/**
 * 読み込んだスレ名から作品名の初期値を選ぶ。記録済みの作品名を優先し、なければスレ検索に使った語を使う。
 * スレ名に含まれない名前は別の作品かもしれないため、推測で入れない。
 */
export function suggestSeriesName(
  threadTitles: readonly string[],
  savedNames: readonly string[],
  searchQuery: string,
): string {
  const titles = threadTitles.map(normalizeThreadTitle);
  const isInTitle = (name: string) => {
    const key = toSeriesKey(name);
    return key !== "" && titles.some((title) => title.includes(key));
  };
  // 「作品」と「作品 第2期」の両方に合うときは、より詳しい名前を選ぶ。
  const [saved] = savedNames.filter(isInTitle).sort((a, b) => b.length - a.length);
  if (saved) return saved;
  const query = searchQuery.trim();
  return isInTitle(query) ? query : "";
}

/** 手動で足した区間が推定した区間と重なっても、1つのCMとして始まりからの遅れを測れるようにまとめる。 */
function mergeSegments(segments: readonly CmTimeRange[]): CmTimeRange[] {
  const merged: CmTimeRange[] = [];
  for (const { startSeconds, endSeconds } of [...segments].sort(
    (a, b) => a.startSeconds - b.startSeconds,
  )) {
    const last = merged.at(-1);
    if (last && startSeconds <= last.endSeconds) {
      merged[merged.length - 1] = {
        startSeconds: last.startSeconds,
        endSeconds: Math.max(last.endSeconds, endSeconds),
      };
    } else merged.push({ startSeconds, endSeconds });
  }
  return merged;
}
