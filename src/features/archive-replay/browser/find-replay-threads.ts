import { createLogger } from "src/app/logger";

import { collectThreadCandidates } from "../domain/thread-collection/candidate-matching";
import type { CollectionWindow } from "../domain/thread-collection/collection-window";
import {
  DEFAULT_THREAD_COLLECTION_PARAMS,
  type ThreadCollectionCandidate,
  type ThreadCollectionSeed,
} from "../domain/thread-collection/types";
import { fetchEdgeArchive, fetchEdgeCurrentThreads } from "./edge-archive-source";

const logger = createLogger("archive-replay");

export interface FindReplayThreadsOptions {
  seed?: ThreadCollectionSeed;
  signal?: AbortSignal;
  /** 索引を1ページ読むたびに呼ぶ。 */
  onPage?: () => void;
}

export interface FoundReplayThreads {
  candidates: ThreadCollectionCandidate[];
  /** 一部を調べられなかったときの、利用者向けの説明。 */
  notices: string[];
  /** 過去ログ索引を読めなかったか。候補がないことと、調べられなかったことを区別する。 */
  archiveFailed: boolean;
}

/** 題名と時間の範囲から実況スレの候補を探す。中止されたらsignalのreasonで失敗する。 */
export async function findReplayThreads(
  query: string,
  range: CollectionWindow,
  { seed, signal, onPage }: FindReplayThreadsOptions = {},
): Promise<FoundReplayThreads> {
  const [archive, current] = await Promise.allSettled([
    fetchEdgeArchive(query, range.startSeconds, range.endSeconds, { signal, onPage }),
    fetchEdgeCurrentThreads(),
  ]);
  signal?.throwIfAborted();
  const notices: string[] = [];
  if (archive.status === "rejected") {
    logger.error("過去ログ索引の取得に失敗しました", archive.reason);
    notices.push("過去ログ索引を取得できませんでした。");
  } else {
    notices.push(...archive.value.failures);
    if (archive.value.matchingTruncated)
      notices.push("検索語に一致するスレが多いため一部のみ表示しています。日時を絞ってください。");
    if (archive.value.broadTruncated)
      notices.push(
        "続きの可能性があるスレは一部のみ調べました。日時を絞ると他にも見つかる場合があります。",
      );
  }
  if (current.status === "rejected") {
    logger.error("現行スレ一覧の取得に失敗しました", current.reason);
    notices.push("現行スレ一覧を取得できませんでした。");
  }
  const listings = [
    ...(archive.status === "fulfilled" ? archive.value.threads : []),
    ...(current.status === "fulfilled" ? current.value : []),
  ];
  return {
    candidates: collectThreadCandidates(
      listings,
      query,
      range,
      DEFAULT_THREAD_COLLECTION_PARAMS,
      seed,
    ),
    notices,
    archiveFailed: archive.status === "rejected" || archive.value.failures.length > 0,
  };
}

/** 初めから選んでおく、確度の高い候補か。 */
export function isLikelyReplayThread({ score }: ThreadCollectionCandidate): boolean {
  return score >= DEFAULT_THREAD_COLLECTION_PARAMS.defaultCheckedThreshold;
}
