import { wait } from "src/app/Defer";
import { createLogger } from "src/app/logger";
import { container } from "src/service-container/index";
import type { IThread } from "src/service-container/interfaces";

const logger = createLogger("write");

/** 送信時刻よりこれだけ前に立ったスレも候補にする。サーバーと端末の時計のずれを許すため。 */
const CREATED_AT_TOLERANCE_MS = 5 * 60 * 1000;

const HTML_ENTITIES: Record<string, string> = {
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&#39;": "'",
};

function normalizeTitle(title: string): string {
  // subject.txt はタイトルを文字参照で返す掲示板があり、空白の扱いも投稿時と変わるため、
  // 照合の前にどちらもそろえる。
  return title
    .replace(/&(?:amp|lt|gt|quot|#39);/g, (entity) => HTML_ENTITIES[entity] ?? entity)
    .replace(/\s+/g, "");
}

/**
 * スレ立て後に取り直した一覧から、立てたスレを探す。
 *
 * 掲示板はスレ立ての結果ページに新しいスレッドキーを載せないため（eddistも「書きこみました」だけを返す）、
 * 同じタイトルで送信時刻以降に立ったスレのうち、いちばん新しいものを立てたスレとみなす。
 */
export function findCreatedThread(
  threads: readonly IThread[],
  subject: string,
  submittedAt: number,
): IThread | null {
  const expectedTitle = normalizeTitle(subject);
  if (expectedTitle === "") return null;
  let found: IThread | null = null;
  for (const thread of threads) {
    if (normalizeTitle(thread.title) !== expectedTitle) continue;
    if (thread.createdAt < submittedAt - CREATED_AT_TOLERANCE_MS) continue;
    if (!found || thread.createdAt > found.createdAt) found = thread;
  }
  return found;
}

// subject.txt への反映が遅れる掲示板があるため、立てたスレが見つかるまで数回だけ取り直す。
const FIND_CREATED_THREAD_ATTEMPTS = 3;
const FIND_CREATED_THREAD_INTERVAL_MS = 2_000;

/** スレ立て後に板の一覧を取り直し、立てたスレを探す。見つからなければ null を返す。 */
export async function findCreatedThreadOnBoard(
  boardUrl: string,
  subject: string,
  submittedAt: number,
): Promise<IThread | null> {
  for (let attempt = 0; attempt < FIND_CREATED_THREAD_ATTEMPTS; attempt += 1) {
    if (attempt > 0) await wait(FIND_CREATED_THREAD_INTERVAL_MS);
    try {
      const { threads } = await container.board.getThreads(boardUrl);
      const found = findCreatedThread(threads, subject, submittedAt);
      if (found) return found;
    } catch (error) {
      logger.error("スレ立て後のスレ一覧を取得できませんでした:", { boardUrl, error });
    }
  }
  return null;
}
