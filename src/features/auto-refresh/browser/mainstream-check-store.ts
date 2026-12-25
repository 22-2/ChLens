import { useEffect } from "react";
import { manualPauseKey } from "src/features/auto-refresh/browser/manual-pause-store";
import { create } from "zustand";

interface MainstreamCheckStore {
  checking: Record<string, boolean>;
  setChecking: (key: string, checking: boolean) => void;
}

/**
 * 本流スレかどうかを確認中のスレ。キーは一時停止と同じく、タブとスレの組にする。
 * 判定はスレ画面とコメント実況が行い、表示はスレ画面の外にあるステータスバーが行うため、ここで共有する。
 */
export const useMainstreamCheckStore = create<MainstreamCheckStore>((set) => ({
  checking: {},
  setChecking: (key, checking) =>
    set((state) => {
      if ((state.checking[key] ?? false) === checking) return state;
      const next = { ...state.checking };
      if (checking) next[key] = true;
      else delete next[key];
      return { checking: next };
    }),
}));

/** スレ画面から、本流の確認中かどうかをステータスバーへ知らせる。 */
export function usePublishMainstreamCheck(
  tabId: string,
  threadUrl: string,
  isChecking: boolean,
): void {
  const key = manualPauseKey(tabId, threadUrl);
  const setChecking = useMainstreamCheckStore((state) => state.setChecking);
  useEffect(() => {
    if (!isChecking) return;
    setChecking(key, true);
    // スレの移動や画面の破棄で、確認中の表示を残さない。
    return () => setChecking(key, false);
  }, [isChecking, key, setChecking]);
}
