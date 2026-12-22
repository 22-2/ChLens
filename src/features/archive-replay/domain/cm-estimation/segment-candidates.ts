import type { CmBinEvidence, CmEvidenceKind } from "./bin-evidence";
import { type CmCoverage, overlapsUnobserved } from "./coverage";
import type { CmSurge } from "./surge";

export interface CmCandidateParams {
  minSegmentSeconds: number;
  maxSegmentSeconds: number;
  /** 境界とみなす入り・明けの得点の下限。 */
  boundaryThreshold: number;
  /** CM中の根拠だけがある場合に、前後の境界を探すときの下限。 */
  seedBoundaryThreshold: number;
  /** 区間の芯とみなすCM中の得点の下限。 */
  seedThreshold: number;
  /** 発言でCM入りを知った場合の遅れ。落ち込みやアイキャッチで知った場合は補正しない。 */
  cueStartLeadSeconds: number;
  endLeadSeconds: number;
  insideCommercialWeight: number;
  insideProgramWeight: number;
  /** 15秒の倍数に近い長さへの弱い加点。CM枠は15秒単位が多いが、合わせるために根拠を曲げない。 */
  roundLengthBonus: number;
  /** 片側の境界が不明な候補の、境界の代わりに使う長さ。 */
  openLengthSeconds: number;
  /** 明けの直後にまた入りの根拠がある境界への減点の倍率。 */
  reentryPenalty: number;
  /** 区間の中が前後より静かな場合の加点の上限。落ち込み・立ち上がりの得点と重なるため小さくする。 */
  quietWeight: number;
  /** 区間の中が前後と変わらない・盛り上がっている場合の減点の上限。 */
  busyWeight: number;
  /** 静けさの加点を始める長さと、上限まで加点する長さ。数十秒の谷は本編でも起こる。 */
  quietLengthSeconds: readonly [number, number];
  /** 前後の静かな側に対する区間内の勢いの比。これを下回るほど加点し、上回るほど減点する。 */
  contrastRatio: number;
  /** 前後の勢いを測る長さ。 */
  contrastWindowSeconds: number;
}

export const DEFAULT_CM_CANDIDATE_PARAMS: CmCandidateParams = {
  minSegmentSeconds: 15,
  maxSegmentSeconds: 240,
  boundaryThreshold: 0.8,
  seedBoundaryThreshold: 0.4,
  seedThreshold: 0.5,
  cueStartLeadSeconds: 15,
  endLeadSeconds: 5,
  insideCommercialWeight: 1,
  insideProgramWeight: 1.5,
  roundLengthBonus: 0.1,
  openLengthSeconds: 60,
  reentryPenalty: 1.5,
  quietWeight: 0.5,
  busyWeight: 1,
  quietLengthSeconds: [30, 60],
  contrastRatio: 0.65,
  contrastWindowSeconds: 60,
};

/** 前後の1窓あたりの件数がこれ未満なら、勢いの差を比べない。 */
const MIN_CONTRAST_COUNT = 1;

export interface CmCandidate {
  startSeconds: number;
  endSeconds: number;
  score: number;
  /** 開始・終了の境界の根拠がそろっているか。片側だけなら参考表示に限る。 */
  hasStart: boolean;
  hasEnd: boolean;
  crossesGap: boolean;
  startKinds: readonly CmEvidenceKind[];
  insideKinds: readonly CmEvidenceKind[];
  endKinds: readonly CmEvidenceKind[];
  counterKinds: readonly CmEvidenceKind[];
  /** どの方向の探索で見つかったか。 */
  origin: "forward" | "backward" | "seed";
}

/**
 * 入りから順方向、明けから逆方向、CM中の芯から両方向に区間を探す。
 * 最初の急増で打ち切らず、範囲内のすべての境界を候補として並べ、選択は後段に任せる。
 */
export function generateCmCandidates(
  evidence: readonly CmBinEvidence[],
  binSeconds: number,
  surges: readonly CmSurge[],
  coverage: CmCoverage,
  params: CmCandidateParams = DEFAULT_CM_CANDIDATE_PARAMS,
): CmCandidate[] {
  const maxBins = Math.floor(params.maxSegmentSeconds / binSeconds);
  const minBins = Math.ceil(params.minSegmentSeconds / binSeconds);
  const isStart = (index: number, threshold: number) =>
    evidence[index]?.observed && evidence[index].enter >= threshold;
  const isEnd = (index: number, threshold: number) =>
    evidence[index]?.observed && evidence[index].exit >= threshold;
  const candidates = new Map<string, CmCandidate | null>();
  /**
   * 組み合わせを候補に加え、提案に使えるかを返す。
   * 補正後の長さや空白で使えない組み合わせを「見つかった」と数えると、ほかの境界を探さなくなるため。
   */
  const addPair = (start: number, end: number, origin: CmCandidate["origin"]): boolean => {
    const key = `${start}:${end}`;
    let candidate = candidates.get(key);
    if (candidate === undefined) {
      const pair = { start, end, origin };
      candidate = buildCandidate(evidence, binSeconds, surges, coverage, params, pair);
      candidates.set(key, candidate);
    }
    return candidate !== null && !candidate.crossesGap;
  };

  evidence.forEach((_, index) => {
    if (isStart(index, params.boundaryThreshold)) {
      let usable = false;
      for (let end = index + minBins; end <= index + maxBins && end < evidence.length; end++) {
        if (!isEnd(end, params.boundaryThreshold)) continue;
        usable = addPair(index, end, "forward") || usable;
      }
      if (!usable) addPair(index, -1, "forward");
    }
    if (isEnd(index, params.boundaryThreshold)) {
      // 明けを発言で確かめられる場合は、勢いの落ち込みだけの弱い入りとも組み合わせる。
      // 強い入りが別にあっても誤りのことがあるため、両方を並べて選択に任せる。
      // 急増だけの明けまで許すと、本編の静かな場面から盛り上がりまでを次々に候補にしてしまう。
      const threshold = isSpokenEnd(evidence[index], params.boundaryThreshold)
        ? params.seedBoundaryThreshold
        : params.boundaryThreshold;
      let usable = false;
      for (let start = index - minBins; start >= Math.max(0, index - maxBins); start--) {
        if (!isStart(start, threshold)) continue;
        usable = addPair(start, index, "backward") || usable;
      }
      // 使える入りがなく明けだけが明瞭な場合は、CM中の根拠が続く範囲を逆にたどる。
      if (!usable && hasCommercialBefore(evidence, index, maxBins, params.seedThreshold)) {
        addPair(-1, index, "backward");
      }
    }
    if (evidence[index].observed && evidence[index].commercial >= params.seedThreshold) {
      // CM中の根拠だけがある場合は、弱い境界まで含めて前後を探す。
      const start = findNearest(evidence, index, -1, maxBins, (at) =>
        isStart(at, params.seedBoundaryThreshold),
      );
      const end = findNearest(evidence, index, 1, maxBins, (at) =>
        isEnd(at, params.seedBoundaryThreshold),
      );
      if (start !== null && end !== null && end - start >= minBins && end - start <= maxBins) {
        addPair(start, end, "seed");
      }
    }
  });

  return [...candidates.values()].filter(
    (candidate): candidate is CmCandidate => candidate !== null,
  );
}

const SPOKEN_END_KINDS: ReadonlySet<CmEvidenceKind> = new Set([
  "return-cue",
  "eyecatch",
  "part-start",
]);

/** 勢いの変化がなくても、明けの発言だけで境界とみなせるか。向きのわからないアイキャッチは含めない。 */
function isSpokenEnd(bin: CmBinEvidence, threshold: number): boolean {
  return bin.evidence.some(
    (item) => item.scale === "exit" && SPOKEN_END_KINDS.has(item.kind) && item.weight >= threshold,
  );
}

function hasCommercialBefore(
  evidence: readonly CmBinEvidence[],
  end: number,
  maxBins: number,
  threshold: number,
): boolean {
  for (let index = end - 1; index >= Math.max(0, end - maxBins); index--) {
    if (evidence[index].commercial >= threshold) return true;
  }
  return false;
}

function findNearest(
  evidence: readonly CmBinEvidence[],
  from: number,
  direction: 1 | -1,
  maxBins: number,
  match: (index: number) => boolean,
): number | null {
  for (let step = direction === 1 ? 1 : 0; step <= maxBins; step++) {
    const index = from + step * direction;
    if (index < 0 || index >= evidence.length) return null;
    if (match(index)) return index;
  }
  return null;
}

function buildCandidate(
  evidence: readonly CmBinEvidence[],
  binSeconds: number,
  surges: readonly CmSurge[],
  coverage: CmCoverage,
  params: CmCandidateParams,
  pair: { start: number; end: number; origin: CmCandidate["origin"] },
): CmCandidate | null {
  const openBins = Math.round(params.openLengthSeconds / binSeconds);
  const hasStart = pair.start >= 0;
  const hasEnd = pair.end >= 0;
  const startIndex = hasStart ? pair.start : Math.max(0, pair.end - openBins);
  const endIndex = hasEnd ? pair.end : Math.min(evidence.length, pair.start + openBins);
  const startBin = evidence[startIndex];
  const startKinds = hasStart ? kindsOf(startBin, "enter") : [];
  const leadSeconds = startKinds.includes("enter-cue") ? params.cueStartLeadSeconds : 0;
  const startSeconds = Math.max(0, startBin.startSeconds - leadSeconds);
  const endBinStart = endIndex * binSeconds;
  // 急増の立ち上がりは秒単位でわかるため、集計窓の先頭より正確な終了位置にできる。
  const surge = hasEnd
    ? surges.find(
        (item) => item.onsetSeconds >= endBinStart && item.onsetSeconds < endBinStart + binSeconds,
      )
    : undefined;
  const endSeconds = Math.max(
    startSeconds + params.minSegmentSeconds,
    (surge ? surge.onsetSeconds : endBinStart) - (hasEnd ? params.endLeadSeconds : 0),
  );
  // 探索の幅は窓の数で測るため、反応の遅れを補正すると上限を超えることがある。補正後の長さで判定する。
  if (endSeconds - startSeconds > params.maxSegmentSeconds) return null;
  const inside = evidence.slice(startIndex, Math.max(startIndex + 1, endIndex));
  const meanCommercial = mean(inside.map((bin) => bin.commercial));
  const meanProgram = mean(inside.map((bin) => bin.program));
  // 区間内の入り・明けの根拠は、区間を二つに分けるべき矛盾として減点する。
  const innerBoundaries = inside
    .slice(1)
    .filter((bin) => bin.exit >= params.boundaryThreshold).length;
  const length = endSeconds - startSeconds;
  const remainder = length % 15;
  const roundBonus = Math.min(remainder, 15 - remainder) <= 2 ? params.roundLengthBonus : 0;
  // 明けの直後にまた落ち込む、入りの直前に急増があるという境界は、広告中の盛り上がりで
  // 区間を割った可能性が高い。最初の急増で打ち切らず、長い候補と比べられるよう減点する。
  const reentry =
    (hasEnd ? maxOf(evidence, endIndex + 1, endIndex + 4, "enter") : 0) +
    (hasStart ? maxOf(evidence, startIndex - 3, startIndex, "exit") : 0);
  const { quietness, balanced } =
    hasStart && hasEnd
      ? measureQuietness(evidence, binSeconds, startIndex, endIndex, params)
      : { quietness: 0, balanced: false };
  const [quietFrom, quietTo] = params.quietLengthSeconds;
  const contrast =
    quietness < 0
      ? quietness * params.busyWeight
      : quietness *
        params.quietWeight *
        Math.max(0, Math.min(1, (length - quietFrom) / (quietTo - quietFrom)));
  const score =
    contrast +
    (hasStart ? startBin.enter : 0) -
    // 前後が同じくらい騒がしければ、境界の直前・直後の急増は広告中の盛り上がりではない。
    reentry * params.reentryPenalty * (balanced ? 1 - Math.max(0, quietness) : 1) +
    (hasEnd ? (evidence[endIndex]?.exit ?? 0) : 0) +
    meanCommercial * params.insideCommercialWeight -
    meanProgram * params.insideProgramWeight -
    innerBoundaries * 0.5 +
    roundBonus;
  const endKinds = hasEnd && evidence[endIndex] ? kindsOf(evidence[endIndex], "exit") : [];
  return {
    startSeconds,
    endSeconds,
    score,
    hasStart,
    hasEnd,
    crossesGap: overlapsUnobserved(
      { startSeconds, endSeconds },
      coverage,
      params.cueStartLeadSeconds,
    ),
    startKinds,
    insideKinds: unique([
      ...inside.flatMap((bin) =>
        bin.evidence
          .filter((item) => item.scale === "commercial" && item.weight > 0)
          .map((item) => item.kind),
      ),
      ...(contrast > 0 ? (["quiet-inside"] as const) : []),
    ]),
    endKinds,
    counterKinds: unique([
      ...inside.flatMap((bin) =>
        bin.evidence
          .filter(
            (item) => item.scale === "program" || (item.scale === "commercial" && item.weight < 0),
          )
          .map((item) => item.kind),
      ),
      ...(contrast < 0 ? (["busy-inside"] as const) : []),
    ]),
    origin: pair.origin,
  };
}

/**
 * 区間の中が前後よりどれだけ静かかを -1〜1 で返す。比べられない場合は 0。
 * balanced は、前と後の勢いが同程度で、どちらも本編とみなせるか。
 * 5秒ごとの落ち込みだけでは、CMの話題が続くだけの本編や、EDの盛り上がりをまたぐ区間と区別できない。
 * 片側だけが騒がしい場面を谷とみなさないよう、前後のうち静かな側と比べる。
 */
function measureQuietness(
  evidence: readonly CmBinEvidence[],
  binSeconds: number,
  startIndex: number,
  endIndex: number,
  params: CmCandidateParams,
): { quietness: number; balanced: boolean } {
  const unknown = { quietness: 0, balanced: false };
  const span = Math.round(params.contrastWindowSeconds / binSeconds);
  const inside = meanCount(evidence, startIndex, endIndex);
  const before = meanCount(evidence, startIndex - span, startIndex);
  const after = meanCount(evidence, endIndex, endIndex + span);
  if (inside === null || (before === null && after === null)) return unknown;
  const outside = Math.min(before ?? Infinity, after ?? Infinity);
  // 前後の件数が少ないと、数件の増減で比が大きく動くため比べない。
  if (outside < MIN_CONTRAST_COUNT) return unknown;
  const difference = (params.contrastRatio - inside / outside) / params.contrastRatio;
  const quietness = Math.max(-1, Math.min(1, difference * 2));
  // 片側しか観測できなければ谷とは確かめられない。静かでないことだけを反証に使う。
  if (before === null || after === null) {
    return { quietness: Math.min(0, quietness), balanced: false };
  }
  return { quietness, balanced: outside / Math.max(before, after) >= params.contrastRatio };
}

/** 1窓あたりの平均件数。観測できた窓が半分に満たなければ null。 */
function meanCount(evidence: readonly CmBinEvidence[], from: number, to: number): number | null {
  const bins = evidence.slice(Math.max(0, from), Math.max(0, to)).filter((bin) => bin.observed);
  return bins.length > 0 && bins.length * 2 >= to - from
    ? mean(bins.map((bin) => bin.count))
    : null;
}

function maxOf(
  evidence: readonly CmBinEvidence[],
  from: number,
  to: number,
  scale: "enter" | "exit",
): number {
  let max = 0;
  for (let index = Math.max(0, from); index < Math.min(evidence.length, to); index++) {
    max = Math.max(max, evidence[index][scale]);
  }
  return max;
}

function kindsOf(bin: CmBinEvidence, scale: "enter" | "exit"): CmEvidenceKind[] {
  return unique(
    bin.evidence.filter((item) => item.scale === scale && item.weight > 0).map((item) => item.kind),
  );
}

function unique<T>(values: readonly T[]): T[] {
  return [...new Set(values)];
}

function mean(values: readonly number[]): number {
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;
}
