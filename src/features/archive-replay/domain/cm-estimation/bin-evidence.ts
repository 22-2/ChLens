import type { CmBin } from "./binning";
import type { CmTimeRange } from "./coverage";
import { type CmPhraseBurst, findMusicRanges, isWithinRanges } from "./phrase-bursts";
import type { ScoredCmBin } from "./scoring";
import type { CmSurge } from "./surge";
import type { CmCue, CmPostFeatures } from "./types";

/** 根拠の種類。区間の根拠表示と、重みの調整に使う。 */
export type CmEvidenceKind =
  | "enter-cue"
  | "during-cue"
  | "return-cue"
  | "resume"
  | "absent"
  | "sponsor"
  | "eyecatch"
  | "part-start"
  | "part"
  | "drop-edge"
  | "rise-edge"
  | "surge"
  | "sustained-drop"
  | "quiet-inside"
  | "busy-inside"
  | "reply-chatter"
  | "ad-reaction"
  | "known-ad-phrase"
  | "music"
  | "music-burst"
  | "opening-end"
  | "ending-start"
  | "known-program-phrase"
  | "line-repeat";

export type CmEvidenceScale = "commercial" | "program" | "enter" | "exit";

export interface CmBinEvidence {
  startSeconds: number;
  observed: boolean;
  /** 窓の投稿数。区間の中と前後の勢いを比べるときに使う。 */
  count: number;
  /** CM中らしさ。区間内部の根拠で、開始・終了の時刻は決めない。 */
  commercial: number;
  /** 本編らしさ。OP・EDや台詞への反応など、除外してはいけない根拠。 */
  program: number;
  /** この窓でCMに入った根拠。 */
  enter: number;
  /** この窓で本編へ戻った根拠。 */
  exit: number;
  evidence: CmEvidenceItem[];
}

export interface CmEvidenceItem {
  scale: CmEvidenceScale;
  kind: CmEvidenceKind;
  weight: number;
}

export interface CmEvidenceParams {
  /** 同じ種類の発言から加点する人数の上限。一つの話題の連投で得点が膨らまないようにする。 */
  authorCap: number;
  enterCue: number;
  duringCue: number;
  returnCue: number;
  resume: number;
  absent: number;
  sponsor: number;
  /** 直後の勢いの変化で、アイキャッチが入り・明けのどちらかわかる場合の加点。 */
  eyecatch: number;
  /** 勢いが変わらず、アイキャッチの向きがわからない場合の両方への加点。 */
  eyecatchUnknown: number;
  partStart: number;
  /** パートへの感想。境界の近くで出るとは限らないため、ほかの根拠の補助に留める。 */
  part: number;
  dropEdge: number;
  riseEdge: number;
  surge: number;
  sustainedDrop: number;
  replyChatter: number;
  adReaction: number;
  knownAdPhrase: number;
  /** CMの始まりで出ると確認した文。毎回同じ場面で出るため、人数を問わず入りの発言1人分とみなす。 */
  knownAdOpening: number;
  music: number;
  musicBurst: number;
  /** OPが終わる頃の勢いの落ち込み。CMを挟まず本編へ続く回もあるため、落ち込みとそろったときだけ加点する。 */
  openingEnd: number;
  /** EDの始まり。直前にCMがない回もあり、組み合わせる入りの根拠と区間の静けさで見分ける。 */
  endingStart: number;
  /** この人数が続けてOP・EDへ反応したら、曲が始まったとみなす。 */
  songMinAuthors: number;
  knownProgramPhrase: number;
  lineRepeat: number;
  /** 前後30秒の勢いの比がこれ以下なら、CM入りの落ち込みとみなす。 */
  dropEdgeRatio: number;
  /** 前後30秒の勢いの比がこれ以上なら、本編復帰の立ち上がりとみなす。 */
  riseEdgeRatio: number;
  /** 前後の比較に使う窓の最小件数。少ないと比率がぶれるため欠測にする。 */
  minEdgeCount: number;
  activityDropRatio: number;
  /** 何度も集中する文は場面に結びつかないため、この回数を超えたら集中の根拠にしない。 */
  maxBurstOccurrences: number;
}

export const DEFAULT_CM_EVIDENCE_PARAMS: CmEvidenceParams = {
  authorCap: 3,
  enterCue: 1,
  duringCue: 0.6,
  returnCue: 1,
  resume: 0.25,
  absent: 1,
  sponsor: 0.3,
  eyecatch: 1,
  eyecatchUnknown: 0.5,
  partStart: 1,
  // 落ち込み・立ち上がり（0.7）と重なっても、境界の下限（0.8）に届かない重みにする。
  part: 0.05,
  // 勢いの変化だけでは境界の下限に届かない重みにし、発言や急増と重なったときに境界とする。
  dropEdge: 0.7,
  riseEdge: 0.7,
  surge: 1,
  sustainedDrop: 0.5,
  replyChatter: 0.2,
  adReaction: 0.4,
  knownAdPhrase: 1,
  knownAdOpening: 1,
  music: 0.6,
  musicBurst: 1.5,
  openingEnd: 0.5,
  endingStart: 1,
  songMinAuthors: 3,
  knownProgramPhrase: 1.5,
  lineRepeat: 0.6,
  dropEdgeRatio: 0.6,
  riseEdgeRatio: 1.6,
  minEdgeCount: 6,
  activityDropRatio: 0.35,
  maxBurstOccurrences: 2,
};

export interface CmPhraseKnowledge {
  /** 過去回で広告への反応と確認した文。 */
  adPhrases: ReadonlySet<string>;
  /** adPhrases のうち、CMの始まりで毎回出た文と、始まりからの平均の遅れ（秒）。 */
  adOpenings: ReadonlyMap<string, number>;
  /** 過去回でOP・EDや本編と確認した文。 */
  programPhrases: ReadonlySet<string>;
}

export interface CmEvidenceInput {
  bins: readonly ScoredCmBin[];
  binSeconds: number;
  surges: readonly CmSurge[];
  bursts: readonly CmPhraseBurst[];
  /** 人数がそろわない定型文も調べるための、元の投稿。 */
  posts: readonly CmPostFeatures[];
  knowledge?: CmPhraseKnowledge;
}

const EDGE_BINS = 6;
/** 曲の始まりへの反応をまとめて数える窓の数（15秒）。 */
const SONG_BINS = 3;
/** 同じ曲への反応は曲が終わる頃まで続く。この秒数以上途切れるまでは、別の曲の始まりとみなさない。 */
const SONG_GAP_SECONDS = 120;
/**
 * OPの始まりへの反応から、OPの終わりまでの秒数の範囲。
 * 曲は約90秒だが、反応の遅れや、曲の後に題名・提供の表示が続く分だけ幅を持たせる。
 */
const OPENING_END_SECONDS = [70, 130] as const;
/** 同じ広告の文がこの秒数以上途切れたら、別のCMへの反応とみなす。 */
const OPENING_GAP_SECONDS = 60;

/**
 * 5秒ごとに、CM中・本編・入り・明けの根拠を別々に積む。
 * 一つの得点にまとめると、広告中の盛り上がりと本編復帰の急増を区別できないため。
 * 得点は比較用で、確率として表示しない。
 */
export function scoreCmEvidence(
  input: CmEvidenceInput,
  params: CmEvidenceParams = DEFAULT_CM_EVIDENCE_PARAMS,
): CmBinEvidence[] {
  const { bins, binSeconds } = input;
  const result = bins.map((bin) => createEvidence(bin));
  const add = (
    index: number,
    scale: CmEvidenceScale,
    kind: CmEvidenceKind,
    weight: number,
  ): void => {
    const target = result[index];
    if (!target || weight === 0) return;
    target[scale] += weight;
    target.evidence.push({ scale, kind, weight });
  };
  const authorWeight = (window: readonly CmBin[], cue: CmCue) => {
    const authors = new Set<string>();
    let total = 0;
    for (const bin of window) {
      for (const author of bin.cueAuthors[cue]) authors.add(author);
      total += bin.cues[cue];
    }
    // IDが不明な場合は人数を確定できないため、1人分として扱い人数の加点を省く。
    const count = authors.size || (total > 0 ? 1 : 0);
    return Math.min(params.authorCap, count);
  };

  const edges = bins.map((_, index) => measureEdge(bins, index, params.minEdgeCount));
  const isDrop = (index: number) => {
    const edge = edges[index];
    return !!edge && edge.ratio <= params.dropEdgeRatio && isSharpest(edges, index);
  };
  const isRise = (index: number) => {
    const edge = edges[index];
    return !!edge && edge.ratio >= params.riseEdgeRatio && isSharpest(edges, index);
  };
  /** 30秒以内に最初に現れる勢いの変化の向き。落ち込みは -1、立ち上がりは 1、なければ 0。 */
  const edgeAfter = (index: number) => {
    for (let at = index; at <= index + EDGE_BINS; at++) {
      if (isDrop(at)) return -1;
      if (isRise(at)) return 1;
    }
    return 0;
  };
  const endingStarts = findSongStarts(bins, "ending", binSeconds, params.songMinAuthors);
  // 楽曲の保護は窓を先読みして付ける。EDの直前はCMが多いため、曲が始まる前のCMまで本編として守らない。
  const isBeforeEnding = (index: number) =>
    endingStarts.some((start) => start - SONG_BINS <= index && index < start);
  bins.forEach((bin, index) => {
    if (!bin.observed) return;
    // 投稿は場面より遅れるため、同じ窓と次の窓の発言をまとめて数える。
    const near = bins.slice(index, index + 2);
    add(index, "enter", "enter-cue", params.enterCue * authorWeight(near, "cm"));
    const returnAuthors = authorWeight(near, "return") + authorWeight(near, "reopen");
    add(index, "exit", "return-cue", params.returnCue * Math.min(params.authorCap, returnAuthors));
    const resumeAuthors = authorWeight(near, "resume");
    // 「きた」1件では再開と決めず、複数人の反応がそろったときだけ弱く加点する。
    if (resumeAuthors >= 2) add(index, "exit", "resume", params.resume * resumeAuthors);
    add(index, "commercial", "during-cue", params.duringCue * authorWeight(near, "during"));
    if (bin.cues.sponsor > 0) {
      add(index, "enter", "sponsor", params.sponsor);
      add(index, "exit", "sponsor", params.sponsor);
    }
    if (bin.cues.eyecatch > 0) {
      // アイキャッチはCMの入りにも明けにも出るため、直後の勢いの向きで見分ける。
      const direction = edgeAfter(index);
      const weight = direction ? params.eyecatch : params.eyecatchUnknown;
      if (direction <= 0) add(index, "enter", "eyecatch", weight);
      if (direction >= 0) add(index, "exit", "eyecatch", weight);
    }
    if (bin.cues["part-start"] > 0) add(index, "exit", "part-start", params.partStart);
    if (bin.cues.part > 0) {
      add(index, "enter", "part", params.part);
      add(index, "exit", "part", params.part);
    }
    // 「CM入れないで」「普段はここでCMなのに」は、前後30秒にCMがない反証として使う。
    const absent = authorWeight(near, "absent");
    if (absent > 0) {
      for (let offset = -EDGE_BINS; offset <= EDGE_BINS; offset++) {
        add(index + offset, "commercial", "absent", -params.absent * absent);
        add(index + offset, "enter", "absent", -params.absent * absent * 0.5);
      }
    }
    // 楽曲への反応は「神ED」1件では保護を確定しない。15秒で2人以上そろったときだけ加点する。
    const music = authorWeight(bins.slice(index, index + 3), "music");
    if (music >= 2 && !isBeforeEnding(index)) add(index, "program", "music", params.music * music);

    // 前後30秒の比は境界の手前から閾値を超えるため、変化が最も確からしい窓だけを境界にする。
    if (isDrop(index)) add(index, "enter", "drop-edge", params.dropEdge);
    if (isRise(index)) add(index, "exit", "rise-edge", params.riseEdge);

    if (isSustainedDrop(bins, index, params.activityDropRatio)) {
      add(index, "commercial", "sustained-drop", params.sustainedDrop);
    }
    if (bin.count >= 3 && bin.anchorRatio >= 0.4) {
      add(index, "commercial", "reply-chatter", params.replyChatter);
    }
  });

  for (const surge of input.surges) {
    add(Math.floor(surge.onsetSeconds / binSeconds), "exit", "surge", params.surge);
  }

  // CMはOPの直後とEDの直前に入りやすい。曲の位置を、勢いだけでは決め切れない境界の裏付けに使う。
  for (const start of findSongStarts(bins, "opening", binSeconds, params.songMinAuthors)) {
    const [from, to] = OPENING_END_SECONDS.map(
      (seconds) => start + Math.round(seconds / binSeconds),
    );
    let end: number | undefined;
    for (let index = from; index <= Math.min(to, bins.length - 1); index++) {
      if (!isDrop(index)) continue;
      if (end === undefined || edges[index]!.change < edges[end]!.change) end = index;
    }
    if (end !== undefined) add(end, "enter", "opening-end", params.openingEnd);
  }
  for (const start of endingStarts) {
    add(start, "exit", "ending-start", params.endingStart);
  }

  const musicRanges = findMusicRanges(input.bursts);
  if (input.knowledge) {
    const { adOpenings } = input.knowledge;
    for (const startSeconds of findAdOpenings(input.posts, adOpenings, musicRanges)) {
      const index = Math.floor(startSeconds / binSeconds);
      add(index, "enter", "known-ad-phrase", params.knownAdOpening);
    }
  }

  for (const burst of input.bursts) {
    const first = Math.floor(burst.startSeconds / binSeconds);
    const last = Math.max(first, Math.ceil(burst.endSeconds / binSeconds) - 1);
    const onset = Math.floor(burst.firstSeconds / binSeconds);
    if (input.knowledge?.programPhrases.has(burst.phraseKey)) {
      for (let index = first; index <= last; index++) {
        add(index, "program", "known-program-phrase", params.knownProgramPhrase);
      }
      continue;
    }
    // OPの歌手が出る広告の文は、曲の間にも集中する。その場面では広告への反応とみなさない。
    if (
      input.knowledge?.adPhrases.has(burst.phraseKey) &&
      !isWithinRanges(musicRanges, burst.firstSeconds)
    ) {
      add(onset, "commercial", "known-ad-phrase", params.knownAdPhrase);
      continue;
    }
    if (burst.cues.includes("music")) {
      for (let index = first; index <= last; index++) {
        if (isBeforeEnding(index)) continue;
        add(index, "program", "music-burst", params.musicBurst);
      }
      continue;
    }
    if (burst.occurrences > params.maxBurstOccurrences) continue;
    // 直後に勢いが落ちる集中は広告への反応、勢いが続く集中は台詞の復唱とみなす。
    const edge = edgeRatio(bins, onset + 1, params.minEdgeCount);
    if (edge === null) continue;
    if (edge <= params.dropEdgeRatio) {
      add(onset, "commercial", "ad-reaction", params.adReaction);
    } else if (edge >= 0.9) {
      add(onset, "program", "line-repeat", params.lineRepeat);
    }
  }
  return result;
}

/**
 * OP・EDへの反応が複数人から続けて出た、最初の窓の番号。
 * 「EDすき」「神ED」のように文が違っても、同じ曲への反応として人数をまとめる。
 */
function findSongStarts(
  bins: readonly CmBin[],
  cue: "opening" | "ending",
  binSeconds: number,
  minAuthors: number,
): number[] {
  const gapBins = Math.round(SONG_GAP_SECONDS / binSeconds);
  const starts: number[] = [];
  let last = Number.NEGATIVE_INFINITY;
  bins.forEach((bin, index) => {
    if (bin.cues[cue] === 0) return;
    const window = bins.slice(index, index + SONG_BINS);
    const authors = new Set(window.flatMap((item) => [...item.cueAuthors[cue]]));
    if (authors.size < minAuthors) return;
    if (index - last > gapBins) starts.push(index);
    last = index;
  });
  return starts;
}

/**
 * CMの始まりで出ると確認した文から、CM入りの時刻を推測する。
 * 毎回同じ場面で出る文は人数がそろわなくても手掛かりになるため、1人の書き込みでも使う。
 */
function findAdOpenings(
  posts: readonly CmPostFeatures[],
  adOpenings: ReadonlyMap<string, number>,
  musicRanges: readonly CmTimeRange[],
): number[] {
  const starts: number[] = [];
  const lastSeen = new Map<string, number>();
  for (const post of [...posts].sort((a, b) => a.offsetSeconds - b.offsetSeconds)) {
    const { phraseKey, offsetSeconds } = post;
    if (!phraseKey || !Number.isFinite(offsetSeconds)) continue;
    const delay = adOpenings.get(phraseKey);
    if (delay === undefined || isWithinRanges(musicRanges, offsetSeconds)) continue;
    const previous = lastSeen.get(phraseKey);
    lastSeen.set(phraseKey, offsetSeconds);
    if (previous !== undefined && offsetSeconds - previous < OPENING_GAP_SECONDS) continue;
    starts.push(Math.max(0, offsetSeconds - delay));
  }
  return starts;
}

function createEvidence(bin: ScoredCmBin): CmBinEvidence {
  return {
    startSeconds: bin.startSeconds,
    observed: bin.observed,
    count: bin.count,
    commercial: 0,
    program: 0,
    enter: 0,
    exit: 0,
    evidence: [],
  };
}

interface CmEdge {
  /** 窓の後30秒と前30秒の件数の比。 */
  ratio: number;
  /** 前後で勢いが変わったと考える確からしさ。増えたときは正、減ったときは負。 */
  change: number;
}

/** 前後15秒の範囲で、同じ向きの変化が最も確からしい窓か。 */
function isSharpest(edges: readonly (CmEdge | null)[], index: number): boolean {
  const { change } = edges[index]!;
  const direction = Math.sign(change);
  for (let offset = -3; offset <= 3; offset++) {
    const other = edges[index + offset];
    if (offset === 0 || !other) continue;
    const difference = (other.change - change) * direction;
    // 同じ値が続く場合は最初の窓だけを境界にする。
    if (difference > 0 || (difference === 0 && offset < 0)) return false;
  }
  return true;
}

/** 窓の後30秒と前30秒の件数の比。どちらかが観測できない、または少なすぎる場合は null。 */
export function edgeRatio(
  bins: readonly ScoredCmBin[],
  index: number,
  minCount: number,
): number | null {
  return measureEdge(bins, index, minCount)?.ratio ?? null;
}

/**
 * 比だけで境界を選ぶと、件数の少ない谷の底で数件違うだけの窓が極小になり、CM入りを遅く見積もる。
 * 位置は、前後の勢いが同じと考えた場合との対数尤度比（ポアソン分布）で選ぶ。
 */
function measureEdge(bins: readonly ScoredCmBin[], index: number, minCount: number): CmEdge | null {
  const before = bins.slice(Math.max(0, index - EDGE_BINS), index);
  const after = bins.slice(index, index + EDGE_BINS);
  if (before.length < EDGE_BINS || after.length < EDGE_BINS) return null;
  if (![...before, ...after].every((bin) => bin.observed)) return null;
  const beforeCount = before.reduce((sum, bin) => sum + bin.count, 0);
  const afterCount = after.reduce((sum, bin) => sum + bin.count, 0);
  if (beforeCount < minCount && afterCount < minCount) return null;
  const expected = (beforeCount + afterCount) / 2;
  const likelihood = countLikelihood(beforeCount, expected) + countLikelihood(afterCount, expected);
  return {
    ratio: afterCount / Math.max(1, beforeCount),
    change: Math.sign(afterCount - beforeCount) * likelihood,
  };
}

export function countLikelihood(count: number, expected: number): number {
  return count > 0 ? count * Math.log(count / expected) : 0;
}

/** 前後15秒の勢いが続けて基準を下回るか。短い谷と長い低下を区別する。 */
function isSustainedDrop(bins: readonly ScoredCmBin[], index: number, ratio: number): boolean {
  const window = bins.slice(Math.max(0, index - 1), index + 2);
  return (
    window.length === 3 &&
    window.every((bin) => bin.activityRatio !== null && bin.activityRatio <= ratio)
  );
}
