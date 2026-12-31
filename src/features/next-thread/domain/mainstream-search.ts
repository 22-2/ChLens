import { DEFAULT_CONFIG } from "src/app/config-defaults";
import { isThreadFull } from "src/features/next-thread/domain/auto-next-thread-trigger";
import {
  buildCandidateScores,
  calculateThreadMomentum,
  isMarkedThread,
  isSameBoard,
} from "src/features/next-thread/domain/candidate-ranking";
import type {
  AutoNextThreadMode,
  CandidateScore,
  MainstreamSearchOptions,
  NextThreadMatch,
} from "src/features/next-thread/domain/next-thread-types";
import { NEXT_THREAD_MIN_SIMILARITY } from "src/features/next-thread/domain/next-thread-types";
import {
  extractThreadSequenceNumber,
  extractThreadTimestamp,
  getThreadSortKey,
  hasAdjacentNonExplicitNumber,
  hasSameSequenceNumber,
  isSameNumberedSeries,
} from "src/features/next-thread/domain/thread-sequence";
import { calculateBaseTitleSimilarity } from "src/features/next-thread/domain/title-similarity";
import type { IThread } from "src/service-container/interfaces";

function filterMainstreamCandidates(
  threads: readonly IThread[],
  options: Required<
    Pick<MainstreamSearchOptions, "originalThreadTitle" | "originalThreadUrl" | "currentThreadUrl">
  > & {
    currentThreadTitle: string;
    minimumResCount: number;
    responseLimit: number | null;
    allowOlderSplit: boolean;
  },
): CandidateScore[] {
  const {
    originalThreadTitle,
    originalThreadUrl,
    currentThreadUrl,
    currentThreadTitle,
    minimumResCount,
    responseLimit,
    allowOlderSplit,
  } = options;
  const originalSortKey = extractThreadTimestamp(originalThreadUrl);
  const candidates = threads.filter((thread) => {
    if (thread.url === currentThreadUrl || thread.url === originalThreadUrl) {
      return false;
    }
    if (isThreadFull(thread.resCount, responseLimit) || thread.resCount < minimumResCount) {
      return false;
    }
    // 移動後の勢い比較でも探索元の板と時系列を守り、同名の別板や過去スレへ戻らない。
    // 移動先より前に立った本流候補は許容し、探索を開始した元スレより後に立ったものへ限定する。
    if (!isSameBoard(thread.url, originalThreadUrl)) {
      return false;
    }
    const candidateSortKey = extractThreadTimestamp(thread.url);
    if (originalSortKey === 0 || candidateSortKey === 0 || candidateSortKey > originalSortKey) {
      return true;
    }
    // 先に立ったスレは前のスレかもしれないため、番号が同じ分裂スレだけを許す。
    return allowOlderSplit && hasSameSequenceNumber(currentThreadTitle, thread.title);
  });

  if (isMarkedThread(originalThreadTitle)) {
    return buildCandidateScores(
      candidates.filter(
        (thread) =>
          isMarkedThread(thread.title) &&
          calculateBaseTitleSimilarity(currentThreadTitle, thread.title) >=
            NEXT_THREAD_MIN_SIMILARITY,
      ),
      originalThreadTitle,
    );
  }

  return buildCandidateScores(candidates, originalThreadTitle).filter((candidate) => {
    const currentSimilarity = calculateBaseTitleSimilarity(
      currentThreadTitle,
      candidate.thread.title,
    );
    if (currentSimilarity < NEXT_THREAD_MIN_SIMILARITY) {
      return false;
    }

    const current = extractThreadSequenceNumber(currentThreadTitle);
    const candidateNumber = extractThreadSequenceNumber(candidate.thread.title);
    const isExactExplicitNext =
      current.isExplicitSequence &&
      candidateNumber.isExplicitSequence &&
      candidateNumber.value - current.value === 1;
    // 変更理由: 副題違いの同じ番号を外すと、過疎スレへ入ったとき人が集まっているスレを見つけられない。
    const isSplitOrLater =
      candidateNumber.value >= current.value &&
      isSameNumberedSeries(currentThreadTitle, candidate.thread.title);
    if (
      currentSimilarity === 1 ||
      isExactExplicitNext ||
      isSplitOrLater ||
      hasAdjacentNonExplicitNumber(currentThreadTitle, candidate.thread.title, currentSimilarity)
    ) {
      return true;
    }
    if (candidate.isStar && (candidate.number === 1 || candidate.number === 2)) {
      return true;
    }
    return !current.hasNumber && candidateNumber.value === 2 && candidateNumber.isExplicitSequence;
  });
}

export function findMainstreamThreadMatch(
  threads: readonly IThread[],
  options: MainstreamSearchOptions,
): NextThreadMatch | null {
  const {
    originalThreadUrl,
    originalThreadTitle,
    currentThreadUrl,
    mode = DEFAULT_CONFIG.auto_next_thread_mode as AutoNextThreadMode,
    minimumResCount = 10,
    responseLimit = null,
    allowOlderSplit = false,
    momentumRatio = 1.5,
    previousThreads,
    previousObservedAt,
    now = Date.now(),
  } = options;
  const currentThread = threads.find((thread) => thread.url === currentThreadUrl);

  if (!currentThread) {
    return null;
  }

  const hasPreviousSnapshot = previousThreads != null && previousObservedAt != null;
  const currentActivity = hasPreviousSnapshot
    ? calculateThreadGrowthRate(currentThread, previousThreads, previousObservedAt, now)
    : calculateThreadMomentum(currentThread, now);
  if (currentActivity <= 0 && !hasPreviousSnapshot) {
    return null;
  }

  const candidates = filterMainstreamCandidates(threads, {
    originalThreadTitle,
    originalThreadUrl,
    currentThreadUrl,
    currentThreadTitle: currentThread.title,
    minimumResCount,
    responseLimit,
    allowOlderSplit,
  });
  const minimumSimilarity = mode === "balanced" ? 0.5 : 0.3;

  const viableCandidates = candidates
    .map((candidate) => ({
      ...candidate,
      activity: hasPreviousSnapshot
        ? calculateThreadGrowthRate(candidate.thread, previousThreads, previousObservedAt, now)
        : calculateThreadMomentum(candidate.thread, now),
    }))
    .filter(
      (candidate) =>
        candidate.similarity >= minimumSimilarity &&
        candidate.activity >
          Math.max(currentActivity, hasPreviousSnapshot ? 0.2 : 0) * momentumRatio,
    )
    .sort((left, right) => {
      if (right.activity !== left.activity) {
        return right.activity - left.activity;
      }
      if (right.similarity !== left.similarity) {
        return right.similarity - left.similarity;
      }
      return getThreadSortKey(right.thread) - getThreadSortKey(left.thread);
    });

  if (viableCandidates.length === 0) {
    return null;
  }

  return {
    thread: viableCandidates[0].thread,
    reason: "mainstream",
    similarity: viableCandidates[0].similarity,
  };
}

/** 伸びていると認める、探索を始めてからの増加レス数。速い実況ほど短い時間で満たす。 */
const GROWING_SERIES_MIN_ADDITIONS = 5;
/** 分裂したスレの、立った時刻のずれとして認める秒数。前日の同名番組へ戻らないための上限。 */
const SPLIT_MAX_AGE_GAP_SECONDS = 60 * 60;

/**
 * 次の番号が見つからないときの移動先として、同じ実況の伸びているスレを探す。
 *
 * 変更理由: 満了しても次スレがまだ立たず、人が同じ番号の別スレへ集まることがある。離席して
 * 何スレも進んだ後も、すぐ次の番号は残っていない。探索の間に増えたことを根拠にして、番号が
 * 同じか先のスレへ移る。
 */
export function findGrowingSeriesThread(
  threads: readonly IThread[],
  currentThread: Pick<IThread, "title" | "url">,
  {
    baselineThreads,
    responseLimit = null,
  }: { baselineThreads: readonly IThread[]; responseLimit?: number | null },
): NextThreadMatch | null {
  const currentNumber = extractThreadSequenceNumber(currentThread.title).value;
  const currentTimestamp = extractThreadTimestamp(currentThread.url);
  const baselineCounts = new Map(baselineThreads.map(({ url, resCount }) => [url, resCount]));
  const growing = threads
    .filter(
      (thread) =>
        thread.url !== currentThread.url &&
        !isThreadFull(thread.resCount, responseLimit) &&
        isSameNumberedSeries(currentThread.title, thread.title) &&
        extractThreadSequenceNumber(thread.title).value >= currentNumber &&
        currentTimestamp - extractThreadTimestamp(thread.url) <= SPLIT_MAX_AGE_GAP_SECONDS &&
        isSameBoard(thread.url, currentThread.url),
    )
    .map((thread) => ({
      thread,
      additions: thread.resCount - (baselineCounts.get(thread.url) ?? 0),
    }))
    .filter(({ additions }) => additions >= GROWING_SERIES_MIN_ADDITIONS)
    .sort((left, right) => right.additions - left.additions)[0];
  if (!growing) return null;

  return {
    thread: growing.thread,
    reason: "mainstream",
    similarity: calculateBaseTitleSimilarity(currentThread.title, growing.thread.title),
  };
}

function calculateThreadGrowthRate(
  thread: IThread,
  previousThreads: readonly IThread[] | undefined,
  previousObservedAt: number | undefined,
  now: number,
): number {
  if (previousThreads == null || previousObservedAt == null || previousObservedAt >= now) {
    return 0;
  }

  const previousThread = previousThreads.find((candidate) => candidate.url === thread.url);
  const previousResCount = previousThread?.resCount ?? 0;
  const elapsedSeconds = Math.max((now - previousObservedAt) / 1000, 1);
  return Math.max(thread.resCount - previousResCount, 0) / elapsedSeconds;
}
