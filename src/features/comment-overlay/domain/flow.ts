/** 取得間隔が分からない入力（fixtureなど）で使う、候補スレ取得と同じ間隔。 */
export const DEFAULT_COMMENT_UPDATE_INTERVAL_MILLISECONDS = 10_000;

/**
 * 取得間隔から削って流す時間の上限。
 * 取得間隔をまるごと使えば投稿の間を完全に再現できるが、全コメントが間隔ぶん遅れる。
 * 次の取得まで画面が止まって見えない範囲で詰め、その分だけ早く表示する。
 */
const MAX_COMPRESSED_MILLISECONDS = 2_000;
const MAX_COMPRESSED_RATIO = 0.4;

/** 予定を過ぎて届いたコメントを、一斉に走り出させないための間隔。 */
const CATCH_UP_SPACING_MILLISECONDS = 120;

const CLOCK_SAMPLE_COUNT = 20;
const MIN_CLOCK_SAMPLES_FOR_DELAY = 5;
const MAX_CLOCK_SKEW_MILLISECONDS = 5 * 60_000;

export interface CommentDisplayDelayOptions {
  /** レス番号順の投稿時刻（epochミリ秒）。読めなかったものはnull。 */
  postedTimes: readonly (number | null)[];
  receivedAt: number;
  updateIntervalMilliseconds?: number;
  /** 受信側の時計が投稿時刻より進んでいる量。通信の遅れも含む。 */
  clockOffsetMilliseconds?: number;
  random?: () => number;
}

/** 1回の取得で届いたコメントを流し切る時間。必ず次の取得より前に終わる。 */
export function calculateCommentPlaybackWindow(updateIntervalMilliseconds: number): number {
  return (
    updateIntervalMilliseconds -
    Math.min(updateIntervalMilliseconds * MAX_COMPRESSED_RATIO, MAX_COMPRESSED_MILLISECONDS)
  );
}

/**
 * 取得でまとまって届いたコメントを、投稿時刻の間隔に沿って流すまでの待ち時間を求める。
 * 件数から決めた一定間隔で流すと、連投や間が消えて機械的に見えるため、投稿の緩急を使う。
 */
export function calculateCommentDisplayDelays({
  postedTimes,
  receivedAt,
  updateIntervalMilliseconds,
  clockOffsetMilliseconds = 0,
  random = Math.random,
}: CommentDisplayDelayOptions): number[] {
  const interval =
    updateIntervalMilliseconds !== undefined &&
    Number.isFinite(updateIntervalMilliseconds) &&
    updateIntervalMilliseconds > 0
      ? updateIntervalMilliseconds
      : DEFAULT_COMMENT_UPDATE_INTERVAL_MILLISECONDS;
  const playbackWindow = calculateCommentPlaybackWindow(interval);
  const catchUpSpacing = Math.min(
    CATCH_UP_SPACING_MILLISECONDS,
    playbackWindow / Math.max(1, postedTimes.length),
  );
  const newestPossibleTime = receivedAt - clockOffsetMilliseconds;
  const times = spreadSameSecond(
    fillMissingTimes(postedTimes, newestPossibleTime, interval, random),
  );

  let previousDelay: number | null = null;
  return times.map((time) => {
    const age = newestPossibleTime - time;
    const progress = Math.min(1, Math.max(0, 1 - age / interval));
    const scheduled = progress * playbackWindow;
    // 前回の取得より古いレスは待つ理由がないためすぐ流し、重ならない程度にだけ間を空ける。
    const minimum: number =
      previousDelay === null ? 0 : previousDelay + (progress === 0 ? catchUpSpacing : 0);
    previousDelay = Math.max(scheduled, minimum);
    return previousDelay;
  });
}

/** 読めない時刻は隣のレスに合わせ、全件読めなければ先頭だけすぐ流して残りを不規則に散らす。 */
function fillMissingTimes(
  postedTimes: readonly (number | null)[],
  newestPossibleTime: number,
  interval: number,
  random: () => number,
): number[] {
  const firstKnown = postedTimes.find((time) => time !== null);
  if (firstKnown == null) {
    return postedTimes
      .map((_, index) => newestPossibleTime - (index === 0 ? 1 : random()) * interval)
      .sort((left, right) => left - right);
  }
  let known = firstKnown;
  return postedTimes.map((time) => (known = time ?? known));
}

/** 秒までしか記録しない掲示板では、同じ秒のレスが一斉に走り出さないよう1秒の中へ散らす。 */
function spreadSameSecond(times: readonly number[]): number[] {
  const counts = new Map<number, number>();
  for (const time of times) counts.set(time, (counts.get(time) ?? 0) + 1);
  const used = new Map<number, number>();
  return times.map((time) => {
    const count = counts.get(time) ?? 1;
    if (count === 1 || time % 1_000 !== 0) return time;
    const index = used.get(time) ?? 0;
    used.set(time, index + 1);
    return time + (index / count) * 1_000;
  });
}

/**
 * 掲示板とPCの時計のずれを、届いたレスの新しさから見積もる。
 * PCの時計が数秒ずれるだけで全コメントが取得直後か終わり際へ固まるため、
 * 直近の取得で最も新しかったレスを「今投稿されたもの」とみなして補正する。
 */
export class CommentClockOffsetEstimator {
  private readonly samples: number[] = [];

  observe(postedTimes: readonly (number | null)[], receivedAt: number): number {
    const known = postedTimes.filter((time): time is number => time !== null);
    if (known.length > 0) {
      const newestAge = receivedAt - Math.max(...known);
      // 日付を書き換える板の未来日時などを、時計のずれとして覚えない。
      if (newestAge >= -MAX_CLOCK_SKEW_MILLISECONDS) {
        this.samples.push(newestAge);
        if (this.samples.length > CLOCK_SAMPLE_COUNT) this.samples.shift();
      }
    }
    if (this.samples.length === 0) return 0;

    const offset = Math.min(...this.samples);
    // 勢いのないスレでは新着自体が古いことがあるため、進みの補正は標本が揃ってから使う。
    return offset > 0 && this.samples.length < MIN_CLOCK_SAMPLES_FOR_DELAY ? 0 : offset;
  }
}
