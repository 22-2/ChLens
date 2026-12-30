import { useEffect, useState } from "react";
import { createLogger } from "src/app/logger";
import {
  describeThreadFetch,
  type ThreadFetchProgress,
} from "src/features/auto-refresh/browser/thread-fetch-progress";
import { useThreadFetchStore } from "src/features/auto-refresh/browser/thread-fetch-store";
import { useViewSurface } from "src/view/browser/hooks/use-view-surface";

const logger = createLogger("AutoRefresh");
const PROGRESS_TICK_MS = 1_000;

/** 429で待たされている残り時間（ミリ秒）。待っていない・調べられない環境では0。 */
async function readRateLimitRemainingMs(threadUrl: string): Promise<number> {
  // 静的に読み込むと、拡張機能の外（テストやStorybook）でwebextension-polyfillが例外を投げる。
  const { platform } = await import("src/app/platform");
  return (await platform.http.getRateLimitRemainingMs?.(threadUrl)) ?? 0;
}

interface UseThreadFetchProgressOptions {
  /** usePublishThreadFetch と同じ、タブとスレの組のキー。 */
  fetchKey: string;
  threadUrl: string;
  /** false の間は計測と制限の問い合わせを行わない（自動更新がOFF、一時停止中など）。 */
  enabled: boolean;
}

/** 表示中のスレの取得の進み具合を、1秒ごとに更新して返す。 */
export function useThreadFetchProgress({
  fetchKey,
  threadUrl,
  enabled,
}: UseThreadFetchProgressOptions): ThreadFetchProgress {
  const { window: viewWindow } = useViewSurface();
  const startedAt = useThreadFetchStore((state) => state.startedAt[fetchKey] ?? null);
  const [now, setNow] = useState(() => Date.now());
  const [rateLimit, setRateLimit] = useState<{ threadUrl: string; until: number } | null>(null);
  // 前のスレの制限を、別の掲示板のスレへ持ち越さない。
  const limitedUntil = rateLimit?.threadUrl === threadUrl ? rateLimit.until : null;
  const isRateLimited = limitedUntil != null && limitedUntil > now;
  const isTicking = enabled && (startedAt != null || isRateLimited);

  useEffect(() => {
    if (!isTicking) return;
    const timerId = viewWindow.setInterval(() => setNow(Date.now()), PROGRESS_TICK_MS);
    return () => viewWindow.clearInterval(timerId);
  }, [isTicking, viewWindow]);

  // 取得の開始・終了と、取得中の1秒ごとに確かめる。期限が分かった後は手元で数え、問い合わせない。
  useEffect(() => {
    if (!enabled || isRateLimited) return;
    let isCurrent = true;
    readRateLimitRemainingMs(threadUrl)
      .then((remainingMs) => {
        if (!isCurrent || remainingMs <= 0) return;
        const checkedAt = Date.now();
        setNow(checkedAt);
        setRateLimit({ threadUrl, until: checkedAt + remainingMs });
      })
      .catch((error: unknown) => {
        // 画面を閉じた後の失敗は表示に関係しない。表示中に続く失敗は、次の問い合わせで記録される。
        if (!isCurrent) return;
        logger.error("アクセス制限の残り時間を取得できませんでした", error);
      });
    return () => {
      isCurrent = false;
    };
  }, [enabled, isRateLimited, now, startedAt, threadUrl]);

  if (!enabled) return { phase: "idle", label: null };
  return describeThreadFetch({ startedAt, limitedUntil, now });
}
