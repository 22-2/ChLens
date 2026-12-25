import { useEffect } from "react";
import { registerDebugStateProvider } from "src/app/debug/debug-api";
import { recordDebugEvent } from "src/app/debug/debug-log";
import { useLatestRef } from "src/view/browser/hooks/use-latest-ref";

/**
 * スレッドの状態値を、外部CLIから確認できるよう公開する。
 *
 * 変更理由: 公開する値は描画ごとに変わるため、登録は一度だけにして、
 * 読み出すたびに最新の描画結果を返す。値の組み立てはスレッド画面の側に残す。
 */
export function useThreadDebugState<T extends { threadUrl: string }>(
  tabId: string,
  snapshot: T,
): void {
  const { threadUrl } = snapshot;
  // 再現時に対象を特定できるよう表示したURLを記録する。
  useEffect(() => {
    recordDebugEvent("thread", "スレを表示しました", { tabId, threadUrl }, { withStack: false });
  }, [tabId, threadUrl]);
  const debugStateRef = useLatestRef(snapshot);
  useEffect(
    () => registerDebugStateProvider(`thread:${tabId}`, () => debugStateRef.current),
    [debugStateRef, tabId],
  );
}
