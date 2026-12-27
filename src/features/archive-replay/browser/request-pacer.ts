export interface RequestPacer {
  /**
   * 前の要求の完了から間隔を空けて実行する。中止されたら待たずにsignalのreasonで失敗する。
   * usedNetworkがfalseを返した結果は相手に負荷をかけていないため、次の間隔に数えない。
   */
  run<T>(
    request: () => Promise<T>,
    signal?: AbortSignal,
    usedNetwork?: (result: T) => boolean,
  ): Promise<T>;
}

function untilAborted<T>(promise: Promise<T>, signal: AbortSignal | undefined): Promise<T> {
  if (!signal) return promise;
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(signal.reason);
    if (signal.aborted) abort();
    else signal.addEventListener("abort", abort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
  });
}

/**
 * まとめて取得するときの要求の間隔を保つ。
 *
 * 変更理由: 共有HTTPの同時数制限だけでは、応答が返るたびに次を送り続けて
 * 掲示板のアクセス制限にかかり、書き込みまで拒否される。間隔は要求の開始ではなく
 * 完了から数え、相手の応答が遅いときほど自然に間が空くようにする。
 */
export function createRequestPacer(intervalMs: number): RequestPacer {
  let nextAllowedAt = 0;
  return {
    async run(request, signal, usedNetwork = () => true) {
      signal?.throwIfAborted();
      const waitMs = nextAllowedAt - Date.now();
      if (waitMs > 0) {
        let timer: ReturnType<typeof setTimeout> | undefined;
        const elapsed = new Promise<void>((resolve) => {
          timer = setTimeout(resolve, waitMs);
        });
        await untilAborted(elapsed, signal).finally(() => clearTimeout(timer));
      }
      let needsInterval = true;
      try {
        const result = await untilAborted(request(), signal);
        needsInterval = usedNetwork(result);
        return result;
      } finally {
        if (needsInterval) nextAllowedAt = Date.now() + intervalMs;
      }
    },
  };
}
