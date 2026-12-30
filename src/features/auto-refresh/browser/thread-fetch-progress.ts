/** 普段の取得は1秒もかからない。毎回文言を出すと更新のたびにバーの幅が揺れるため、遅いときだけ出す。 */
const SLOW_FETCH_SEC = 1;
/** ここまで返らなければ掲示板の応答を待っているとみなし、画面が固まっていないと分かるよう秒数を進める。 */
const STALLED_FETCH_SEC = 5;

export interface ThreadFetchProgress {
  /**
   * - idle: 取得していない
   * - fetching: 取得中（遅れていないので文言は出さない）
   * - slow / stalled: 取得に時間がかかっている
   * - rateLimited: 429で待っている。取得を始めていても、要求はまだ送られていない
   */
  phase: "idle" | "fetching" | "slow" | "stalled" | "rateLimited";
  /** バーに出す文言。追従状態の表示を置き換えないときは null。 */
  label: string | null;
}

interface ThreadFetchTiming {
  startedAt: number | null;
  limitedUntil: number | null;
  now: number;
}

function formatRemaining(totalSec: number): string {
  if (totalSec < 60) return `${totalSec}秒`;
  const totalMin = Math.floor(totalSec / 60);
  if (totalMin < 60) return `${totalMin}分${totalSec % 60}秒`;
  return `${Math.floor(totalMin / 60)}時間${totalMin % 60}分`;
}

export function describeThreadFetch({
  startedAt,
  limitedUntil,
  now,
}: ThreadFetchTiming): ThreadFetchProgress {
  if (limitedUntil != null && limitedUntil > now) {
    const remainingSec = Math.ceil((limitedUntil - now) / 1000);
    return { phase: "rateLimited", label: `制限中 あと${formatRemaining(remainingSec)}` };
  }
  if (startedAt == null) return { phase: "idle", label: null };

  // 制限が明けるまで要求は送られないため、応答待ちの秒数には含めない。
  const sentAt = Math.max(startedAt, limitedUntil ?? 0);
  // 1秒間隔のタイマーがわずかに早く届いても表示が1秒遅れないよう、四捨五入する。
  const elapsedSec = Math.round((now - sentAt) / 1000);
  if (elapsedSec >= STALLED_FETCH_SEC) {
    return { phase: "stalled", label: `応答待ち ${elapsedSec}秒` };
  }
  if (elapsedSec >= SLOW_FETCH_SEC) return { phase: "slow", label: "読み込み中" };
  return { phase: "fetching", label: null };
}
