import { useEffect } from "react";
import { manualPauseKey } from "src/features/auto-refresh/browser/manual-pause-store";
import { create } from "zustand";

interface ThreadFetchStore {
  /** 取得を始めた時刻（epochミリ秒）。取得していないスレは持たない。 */
  startedAt: Record<string, number>;
  setStartedAt: (key: string, startedAt: number | null) => void;
}

/**
 * 取得中のスレ。キーは一時停止と同じく、タブとスレの組にする。
 * 取得はスレ画面が行い、表示はスレ画面の外にあるステータスバーが行うため、ここで共有する。
 */
export const useThreadFetchStore = create<ThreadFetchStore>((set) => ({
  startedAt: {},
  setStartedAt: (key, startedAt) =>
    set((state) => {
      const next = { ...state.startedAt };
      if (startedAt == null) delete next[key];
      else next[key] = startedAt;
      return { startedAt: next };
    }),
}));

/** スレ画面から、取得中かどうかをステータスバーへ知らせる。 */
export function usePublishThreadFetch(tabId: string, threadUrl: string, isFetching: boolean): void {
  const key = manualPauseKey(tabId, threadUrl);
  const setStartedAt = useThreadFetchStore((state) => state.setStartedAt);
  useEffect(() => {
    if (!isFetching) return;
    setStartedAt(key, Date.now());
    // スレの移動や画面の破棄で、読み込み中の表示を残さない。
    return () => setStartedAt(key, null);
  }, [isFetching, key, setStartedAt]);
}
