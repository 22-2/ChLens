const DEFAULT_RATE_LIMIT_MS = 60_000;
const MAX_RATE_LIMIT_MS = 5 * 60_000;
const MAX_RETRY_AFTER_MS = 2_147_000_000;

interface RateLimitResponse {
  status: number;
  headers: Record<string, string>;
}

/** Retry-After（秒数またはHTTP日時）をミリ秒で返す。ないとき・読めないときは null を返す。 */
export function readRetryAfterMs(
  headers: Record<string, string>,
  now: number = Date.now(),
): number | null {
  const retryAfter = Object.entries(headers).find(
    ([name]) => name.toLowerCase() === "retry-after",
  )?.[1];
  if (!retryAfter) return null;

  if (/^\d+$/.test(retryAfter.trim())) {
    return Math.min(Number(retryAfter.trim()) * 1_000, MAX_RETRY_AFTER_MS);
  }
  const retryAt = Date.parse(retryAfter);
  return Number.isNaN(retryAt) ? null : Math.min(Math.max(0, retryAt - now), MAX_RETRY_AFTER_MS);
}

// 変更理由: 読み込みと書き込みは別々のHTTPクライアントを通るため、書き込みだけが429になると
// 読み込み側は制限に気づかず取得を続けていた。どちらの429も同じ場所へ記録し、
// 後回しにできる取得（実況の候補スレなど）が控えられるようにする。
const limitedUntilByHost = new Map<string, number>();

/** 窓の間で共有する制限の記録。 */
export interface RateLimitRecord {
  host: string;
  /** 制限が明ける時刻（epochミリ秒）。 */
  until: number;
}

const recordListeners = new Set<(record: RateLimitRecord) => void>();

function getHost(url: string): string | null {
  try {
    return new URL(url).host.toLowerCase();
  } catch {
    return null;
  }
}

/** 応答が429なら、そのホストを制限中として記録する。 */
export function recordRateLimit(url: string, response: RateLimitResponse): void {
  if (response.status !== 429) return;
  const host = getHost(url);
  if (host == null) return;

  const now = Date.now();
  // 掲示板が待ち時間を示さないときは、分単位の制限が明けるまで待つ。
  const delay = Math.min(
    readRetryAfterMs(response.headers, now) ?? DEFAULT_RATE_LIMIT_MS,
    MAX_RATE_LIMIT_MS,
  );
  const record = { host, until: now + delay };
  applyRateLimit(record);
  for (const listener of recordListeners) listener(record);
}

/** 制限の記録を取り込む。別の窓から届いた記録を送り返さないよう、購読者へは知らせない。 */
export function applyRateLimit({ host, until }: RateLimitRecord): void {
  const capped = Math.min(until, Date.now() + MAX_RATE_LIMIT_MS);
  limitedUntilByHost.set(host, Math.max(limitedUntilByHost.get(host) ?? 0, capped));
}

/** この窓で429を記録したときの通知を受け取る。 */
export function onRateLimitRecorded(listener: (record: RateLimitRecord) => void): () => void {
  recordListeners.add(listener);
  return () => recordListeners.delete(listener);
}

/** 直近の429による制限中か。 */
export function isRateLimited(url: string): boolean {
  const host = getHost(url);
  return host != null && (limitedUntilByHost.get(host) ?? 0) > Date.now();
}

export function resetRateLimitsForTest(): void {
  limitedUntilByHost.clear();
  recordListeners.clear();
}
