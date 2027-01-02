/**
 * ニコニコ実況の「A」「B」だけの書き込みから、番組の区切りの時刻を求める。
 *
 * 実況ではパートが始まると、記号だけを一斉に書く習慣がある。掲示板の実況にはこの習慣がないため、
 * 同じ放送へのニコニコ実況を時刻合わせの目印にだけ使い、コメント自体は流さない。
 * どちらも実際の時刻で記録されているので、求めた時刻をそのまま掲示板のログに使える。
 */
export const PROGRAM_MARKER_SYMBOLS = ["OP", "A", "B", "C", "ED"] as const;
export type ProgramMarkerSymbol = (typeof PROGRAM_MARKER_SYMBOLS)[number];

/** 記号だけの書き込み1件。personは、同じログの中で人を区別するための連番。 */
export interface ProgramMarkerPost {
  symbol: ProgramMarkerSymbol;
  /** 投稿時刻（epochミリ秒）。 */
  at: number;
  person: number;
}

export interface ProgramMarker {
  symbol: ProgramMarkerSymbol;
  /** 最初に書き込まれた時刻。後の人ほど反応が遅いので、平均ではなく先頭を使う。 */
  at: number;
  people: number;
}

/** 再生位置に直した目印。 */
export interface ReplayProgramMarker extends ProgramMarker {
  seconds: number;
}

/** 同じ記号の書き込みを1つの固まりとみなす間隔。 */
const CLUSTER_GAP_MS = 10_000;
/** 1人だけの書き込みは、冗談や書き遅れと区別できない。 */
const MIN_PEOPLE = 2;
/** 同じ記号の最大の固まりに対してこの割合に満たないものは、書き遅れや雑談とみなす。 */
const MIN_PEOPLE_RATIO = 0.25;
/** OPの開始からAパートまでの上限。間にCMと提供が入る番組も含める。 */
const OP_LOOKBACK_MS = 5 * 60_000;
/** 書き込みは場面より1〜4秒ほど遅れるため、移動先をその分だけ手前に置く。 */
export const PROGRAM_MARKER_LEAD_SECONDS = 2;

const SYMBOL_PATTERN = /^(OP|ED|[ABC])(?:パート)?[!ー~。]*$/;

/** 本文全体が記号だけの場合に、その記号を返す。全角・半角と大文字・小文字は区別しない。 */
export function parseProgramMarkerSymbol(text: string): ProgramMarkerSymbol | null {
  const match = SYMBOL_PATTERN.exec(text.normalize("NFKC").replace(/\s+/g, "").toUpperCase());
  return match ? (match[1] as ProgramMarkerSymbol) : null;
}

function findClusters(
  posts: readonly ProgramMarkerPost[],
  symbol: ProgramMarkerSymbol,
): ProgramMarker[] {
  const groups: ProgramMarkerPost[][] = [];
  for (const post of posts
    .filter((candidate) => candidate.symbol === symbol)
    .sort((left, right) => left.at - right.at)) {
    const group = groups.at(-1);
    const previous = group?.at(-1);
    if (group && previous && post.at - previous.at <= CLUSTER_GAP_MS) group.push(post);
    else groups.push([post]);
  }
  const clusters = groups
    .map((group) => ({
      symbol,
      at: group[0].at,
      people: new Set(group.map(({ person }) => person)).size,
    }))
    .filter(({ people }) => people >= MIN_PEOPLE);
  const largest = Math.max(0, ...clusters.map(({ people }) => people));
  return clusters.filter(({ people }) => people >= largest * MIN_PEOPLE_RATIO);
}

/**
 * 複数人が続けて書いた記号を、番組の区切りとして時刻順に返す。
 * 同じ記号の大きな固まりが複数あるときは、どちらが正しいか決められないため全て返す。
 */
export function detectProgramMarkers(posts: readonly ProgramMarkerPost[]): ProgramMarker[] {
  const parts = (["A", "B", "C", "ED"] as const).flatMap((symbol) => findClusters(posts, symbol));
  // 変更理由: 「OP」は別の意味の冗談でも番組中に何度も固まる。Aパートの直前で最も多いものに限る。
  const openings = new Map<number, ProgramMarker>();
  const openingClusters = findClusters(posts, "OP");
  for (const part of parts) {
    if (part.symbol !== "A") continue;
    const opening = openingClusters
      .filter(({ at }) => at < part.at && part.at - at <= OP_LOOKBACK_MS)
      .reduce<ProgramMarker | null>(
        (best, candidate) => (best && best.people >= candidate.people ? best : candidate),
        null,
      );
    if (opening) openings.set(opening.at, opening);
  }
  return [...openings.values(), ...parts].sort((left, right) => left.at - right.at);
}

/** 読み込んだログの範囲にある目印だけを、再生位置に直す。 */
export function toReplayProgramMarkers(
  markers: readonly ProgramMarker[],
  timeline: { startAt: number; durationSeconds: number },
): ReplayProgramMarker[] {
  return markers
    .map((marker) => ({ ...marker, seconds: (marker.at - timeline.startAt) / 1_000 }))
    .filter(({ seconds }) => seconds >= 0 && seconds <= timeline.durationSeconds);
}
