import type { CmTimeRange } from "./coverage";
import { unionLength } from "./ranges";
import type { CmCandidate } from "./segment-candidates";
import type { CmTotalConstraint } from "./types";

export interface CmSelectionParams {
  /** 区間を1つ増やすごとの減点。細かい区間の乱立と、根拠の薄い区間の追加を抑える。 */
  segmentPenalty: number;
  /** 合計制約との差が許容幅を超えた15秒ごとの減点。 */
  totalPenaltyPer15Seconds: number;
  /** 合計秒数を状態として持つときの刻み。 */
  totalStepSeconds: number;
}

export const DEFAULT_CM_SELECTION_PARAMS: CmSelectionParams = {
  segmentPenalty: 0.5,
  totalPenaltyPer15Seconds: 0.3,
  totalStepSeconds: 5,
};

export interface CmSelectionInput {
  candidates: readonly CmCandidate[];
  /** 承認済み・手動の区間。固定し、重なる候補は選ばない。 */
  locked?: readonly CmTimeRange[];
  /** 未承認の編集区間は合計に加えず、競合する候補を最適化の前に除く。 */
  edited?: readonly CmTimeRange[];
  /** 却下済みの区間。半分以上重なる候補は再提案しない。 */
  rejected?: readonly CmTimeRange[];
  constraints?: readonly CmTotalConstraint[];
  /** 取得範囲外や空白。この間に流れたCMは候補にできないため、合計の不足を減点しない。 */
  unobserved?: readonly CmTimeRange[];
}

/**
 * 重ならない候補の組み合わせを、得点の合計が最大になるように選ぶ。
 * 終了順に並べ、各候補を採る場合は開始前に終わった候補までの最良値に加える動的計画法。
 * 区間ごとの減点で、候補ゼロも許す。合計制約がある範囲では累積の除外秒数も状態に持つ。
 */
export function selectCmCandidates(
  input: CmSelectionInput,
  params: CmSelectionParams = DEFAULT_CM_SELECTION_PARAMS,
): CmCandidate[] {
  const locked = input.locked ?? [];
  const rejected = input.rejected ?? [];
  const usable = input.candidates.filter(
    (candidate) =>
      candidate.score - params.segmentPenalty > 0 &&
      !locked.some((range) => overlap(candidate, range) > 0) &&
      !input.edited?.some((range) => overlap(candidate, range) > 0) &&
      !rejected.some((range) => overlap(candidate, range) >= length(candidate) / 2),
  );
  const constraints = pickConstraints(input.constraints ?? []);
  const selected: CmCandidate[] = [];
  for (const constraint of constraints) {
    // 承認済みの区間が重なっていても、実際に除外される秒数は一度だけ数える。
    const within = { startSeconds: constraint.fromSeconds, endSeconds: constraint.toSeconds };
    const lockedSeconds = unionLength(locked, within);
    // 観測できない範囲のうち、承認済みの区間で埋まっていない秒数。CMがどれだけ流れたかは分からない。
    const unknownSeconds =
      unionLength([...locked, ...(input.unobserved ?? [])], within) - lockedSeconds;
    selected.push(
      ...selectWithTotals(
        usable.filter((candidate) => containedIn(candidate, constraint)),
        constraint,
        { lockedSeconds, unknownSeconds },
        params,
      ),
    );
  }
  // 制約範囲の外や、範囲の端をまたぐ候補は、範囲内で選んだ区間と重なるものを先に除いてから選ぶ。
  // 選んだ後に除くと、除かれる候補との競合で負けた有効な候補まで失うため。
  const outside = selectWithoutTotals(
    usable.filter(
      (candidate) =>
        !constraints.some((item) => containedIn(candidate, item)) &&
        !selected.some((other) => overlap(candidate, other) > 0),
    ),
    params,
  );
  return [...selected, ...outside].sort((a, b) => a.startSeconds - b.startSeconds);
}

/**
 * 同期点の制約は範囲が狭く正確なため、配信尺より優先する。
 * 重なる制約を同時に満たそうとすると状態が膨らむため、先に採った制約と重なるものは使わない。
 */
function pickConstraints(constraints: readonly CmTotalConstraint[]): CmTotalConstraint[] {
  const syncAnchors = constraints.filter((constraint) => constraint.source === "sync-anchors");
  const preferred = syncAnchors.length
    ? syncAnchors
    : constraints.filter((constraint) => constraint.source === "stream-length");
  const picked: CmTotalConstraint[] = [];
  for (const constraint of [...preferred].sort((a, b) => a.fromSeconds - b.fromSeconds)) {
    const overlapsPicked = picked.some(
      (other) =>
        constraint.fromSeconds < other.toSeconds && other.fromSeconds < constraint.toSeconds,
    );
    if (!overlapsPicked) picked.push(constraint);
  }
  return picked;
}

function selectWithoutTotals(
  candidates: readonly CmCandidate[],
  params: CmSelectionParams,
): CmCandidate[] {
  const sorted = [...candidates].sort((a, b) => a.endSeconds - b.endSeconds);
  const best: number[] = [0];
  const choice: (number | null)[] = [null];
  for (let index = 0; index < sorted.length; index++) {
    const candidate = sorted[index];
    const previous = lastEndingBefore(sorted, index, candidate.startSeconds);
    const take = best[previous + 1] + candidate.score - params.segmentPenalty;
    const skip = best[index];
    best.push(Math.max(take, skip));
    choice.push(take > skip ? previous : null);
  }
  const selected: CmCandidate[] = [];
  for (let index = sorted.length; index > 0;) {
    const previous = choice[index];
    if (previous === null) {
      index--;
      continue;
    }
    selected.push(sorted[index - 1]);
    index = previous + 1;
  }
  return selected.reverse();
}

interface TotalState {
  value: number;
  /** 直前に採った候補の位置。復元に使う。 */
  taken: number | null;
  previousTotal: number;
  previousIndex: number;
}

function selectWithTotals(
  candidates: readonly CmCandidate[],
  constraint: CmTotalConstraint,
  { lockedSeconds, unknownSeconds }: { lockedSeconds: number; unknownSeconds: number },
  params: CmSelectionParams,
): CmCandidate[] {
  const sorted = [...candidates].sort((a, b) => a.endSeconds - b.endSeconds);
  const step = params.totalStepSeconds;
  // states[i] は先頭 i 件まで見たときの、合計秒数（刻み）ごとの最良値。
  const states: Map<number, TotalState>[] = [new Map([[0, emptyState()]])];
  for (let index = 0; index < sorted.length; index++) {
    const candidate = sorted[index];
    const next = new Map(states[index]);
    const previous = lastEndingBefore(sorted, index, candidate.startSeconds);
    const added = Math.round(length(candidate) / step);
    for (const [total, state] of states[previous + 1]) {
      const value = state.value + candidate.score - params.segmentPenalty;
      const key = total + added;
      const current = next.get(key);
      if (!current || value > current.value) {
        next.set(key, { value, taken: index, previousTotal: total, previousIndex: previous + 1 });
      }
    }
    states.push(next);
  }
  const final = states[sorted.length];
  let bestKey = 0;
  let bestValue = Number.NEGATIVE_INFINITY;
  for (const [total, state] of final) {
    const difference = total * step + lockedSeconds - constraint.totalCmSeconds;
    // 超過はそのまま減点する。不足は、観測できない範囲で流れたCMの可能性がある分を差し引く。
    const mismatch = difference >= 0 ? difference : Math.max(0, -difference - unknownSeconds);
    const excess = Math.max(0, mismatch - constraint.toleranceSeconds);
    const value = state.value - (excess / 15) * params.totalPenaltyPer15Seconds;
    if (value > bestValue) {
      bestValue = value;
      bestKey = total;
    }
  }
  const selected: CmCandidate[] = [];
  let index = sorted.length;
  let total = bestKey;
  while (index > 0) {
    const state = states[index].get(total);
    if (!state || state.taken === null) break;
    // 採らなかった候補を飛ばし、この状態を作った候補まで戻る。
    if (state.taken !== index - 1) {
      index = state.taken + 1;
      continue;
    }
    selected.push(sorted[state.taken]);
    total = state.previousTotal;
    index = state.previousIndex;
  }
  return selected.reverse();
}

function emptyState(): TotalState {
  return { value: 0, taken: null, previousTotal: 0, previousIndex: 0 };
}

/** 終了順に並んだ候補のうち、指定秒までに終わる最後の位置。なければ -1。 */
function lastEndingBefore(sorted: readonly CmCandidate[], index: number, seconds: number): number {
  for (let at = index - 1; at >= 0; at--) {
    if (sorted[at].endSeconds <= seconds) return at;
  }
  return -1;
}

function overlap(a: CmTimeRange, b: CmTimeRange): number {
  return Math.max(
    0,
    Math.min(a.endSeconds, b.endSeconds) - Math.max(a.startSeconds, b.startSeconds),
  );
}

function length(range: CmTimeRange): number {
  return range.endSeconds - range.startSeconds;
}

function containedIn(range: CmTimeRange, constraint: CmTotalConstraint): boolean {
  return range.startSeconds >= constraint.fromSeconds && range.endSeconds <= constraint.toSeconds;
}
