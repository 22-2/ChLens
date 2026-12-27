import { createLogger } from "src/app/logger";
import { isRateLimited } from "src/app/platform/rate-limit";
import { stripHtml } from "src/core/util/strip-html";
import { container } from "src/service-container";
import type { IThreadDetail } from "src/service-container/interfaces";

import { createRequestPacer, type RequestPacer } from "./request-pacer";

const logger = createLogger("archive-replay");

const THREAD_REQUEST_INTERVAL_MS = 1_000;
// 読み込みをやり直しても間隔が保たれるよう、窓の中で1つを共有する。
const threadPacer = createRequestPacer(THREAD_REQUEST_INTERVAL_MS);

export interface LoadedReplayThread {
  threadUrl: string;
  thread: IThreadDetail;
  /** 最新の取得に失敗し、保存済みのログで代用した理由。 */
  staleReason?: string;
}

export interface ReplayThreadsLoadResult {
  threads: readonly LoadedReplayThread[];
  failures: readonly { threadUrl: string; message: string }[];
  /** アクセス制限のため取得しなかったスレ。 */
  rateLimited: readonly string[];
  /** 利用者が止めたため取得しなかったスレ。 */
  cancelled: readonly string[];
}

export interface LoadReplayThreadsOptions {
  signal: AbortSignal;
  /** URLごとの最終的なレス数。保存済みのdat落ちログがこの件数なら通信を省く。 */
  expectedResCounts?: ReadonlyMap<string, number>;
  onProgress?: (processed: number) => void;
  pacer?: RequestPacer;
}

/**
 * 再生するスレを1本ずつ間隔を空けて取得する。
 * 429を受けたホストの残りは取得せず、どれが欠けたかを呼び出し元へ返す。
 */
export async function loadReplayThreads(
  threadUrls: readonly string[],
  { signal, expectedResCounts, onProgress, pacer = threadPacer }: LoadReplayThreadsOptions,
): Promise<ReplayThreadsLoadResult> {
  const threads: LoadedReplayThread[] = [];
  const failures: { threadUrl: string; message: string }[] = [];
  const rateLimited: string[] = [];
  const cancelled: string[] = [];

  for (const [index, threadUrl] of threadUrls.entries()) {
    if (signal.aborted) {
      cancelled.push(...threadUrls.slice(index));
      break;
    }
    if (isRateLimited(threadUrl)) {
      rateLimited.push(threadUrl);
      onProgress?.(index + 1);
      continue;
    }
    try {
      const expectedResCount = expectedResCounts?.get(threadUrl);
      const thread = await pacer.run(
        () => container.thread.getThread(threadUrl, { expectedResCount }),
        signal,
        (result) => result.fromCache !== true,
      );
      // 変更理由: getThreadは取得に失敗しても例外にせず、messageを付けて返す。
      // 見落とすと、取得できなかったスレが0レスのスレとして黙って再生に混ざる。
      const message = thread.message ? stripHtml(thread.message) : null;
      if (message === null) {
        threads.push({ threadUrl, thread });
      } else if (thread.res.length > 0) {
        logger.warn("スレッドを取得できず、保存済みのログを使います", { threadUrl, message });
        threads.push({ threadUrl, thread, staleReason: message });
      } else if (isRateLimited(threadUrl)) {
        rateLimited.push(threadUrl);
      } else {
        logger.error("スレッドの取得に失敗しました", { threadUrl, message });
        failures.push({ threadUrl, message });
      }
    } catch (error: unknown) {
      if (signal.aborted) {
        cancelled.push(...threadUrls.slice(index));
        break;
      }
      // URL単位の失敗は他スレの取得を止めず、画面に残して利用者が確認できるようにする。
      logger.error("スレッドの取得に失敗しました", { threadUrl, error });
      failures.push({
        threadUrl,
        message: error instanceof Error ? error.message : "取得に失敗しました",
      });
    }
    onProgress?.(index + 1);
  }

  if (rateLimited.length > 0) {
    logger.warn("アクセス制限のため、スレッドの一括取得を打ち切りました", { rateLimited });
  }
  return { threads, failures, rateLimited, cancelled };
}
