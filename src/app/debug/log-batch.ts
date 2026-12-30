import { type DebugLogEntry, subscribeDebugLog } from "src/app/debug/debug-log";

const FLUSH_INTERVAL_MS = 2000;
const FLUSH_BATCH_SIZE = 50;

interface LogBatchOptions {
  target: Window;
  /** 保存する記録だけを通す。 */
  accepts: (entry: DebugLogEntry) => boolean;
  write: (entries: readonly DebugLogEntry[]) => Promise<void>;
  /** 保存に失敗したときの警告。 */
  failureMessage: string;
}

export interface LogBatch {
  /** 保存待ちの記録をすぐ書き込み、書き込みが終わるまで待つ。 */
  flush: () => Promise<void>;
  /** 残りを保存してから購読を外す。 */
  stop: () => void;
}

/**
 * 記録を一定件数・一定時間ごとにまとめて保存する。
 * 保存の失敗は記録の経路（console）を巻き込まないよう、最初の1回だけ警告にして以後は捨てる。
 */
export function startLogBatch({
  target,
  accepts,
  write,
  failureMessage,
}: LogBatchOptions): LogBatch {
  let buffer: DebugLogEntry[] = [];
  let timer: ReturnType<typeof setTimeout> | null = null;
  let reportedFailure = false;

  const flush = async (): Promise<void> => {
    if (timer != null) {
      clearTimeout(timer);
      timer = null;
    }
    if (buffer.length === 0) return;
    const batch = buffer;
    buffer = [];
    try {
      await write(batch);
    } catch (error: unknown) {
      if (reportedFailure) return;
      reportedFailure = true;
      console.warn(`[ChLens Debug] ${failureMessage}。以後の失敗は報告しません:`, error);
    }
  };

  const unsubscribe = subscribeDebugLog((entry) => {
    if (!accepts(entry)) return;
    buffer.push(entry);
    if (buffer.length >= FLUSH_BATCH_SIZE) {
      void flush();
    } else {
      timer ??= setTimeout(() => void flush(), FLUSH_INTERVAL_MS);
    }
  });

  // 画面を閉じる直前の分が失われないよう、非表示になった時点で保存する。
  const onHidden = (): void => {
    if (target.document?.visibilityState === "hidden") void flush();
  };
  const onPageHide = (): void => void flush();
  target.addEventListener("pagehide", onPageHide);
  target.document?.addEventListener("visibilitychange", onHidden);

  return {
    flush,
    stop: () => {
      unsubscribe();
      target.removeEventListener("pagehide", onPageHide);
      target.document?.removeEventListener("visibilitychange", onHidden);
      void flush();
    },
  };
}
