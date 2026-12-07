import { useEffect } from "react";
import { registerDebugStateProvider } from "src/app/debug/debug-api";
import { useLatestRef } from "src/view/browser/hooks/use-latest-ref";

/**
 * スレッドの状態値を、外部CLIから確認できるよう公開する。
 *
 * 変更理由: 公開する値は描画ごとに変わるため、登録は一度だけにして、
 * 読み出すたびに最新の描画結果を返す。値の組み立てはスレッド画面の側に残す。
 */
export function useThreadDebugState<T extends object>(tabId: string, snapshot: T): void {
  const debugStateRef = useLatestRef(snapshot);
  useEffect(
    () => registerDebugStateProvider(`thread:${tabId}`, () => debugStateRef.current),
    [debugStateRef, tabId],
  );
}
