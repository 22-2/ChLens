import { type RefObject, useCallback, useEffect, useState } from "react";

import type { CmSyncAnchor } from "../domain/sync-anchors";

/** 微調整が落ち着いたとみなすまでの待ち時間。 */
const SETTLE_DELAY_MS = 5_000;

/** 再生位置の微調整が落ち着いた時点を、動画との同期点として記録する。 */
export function useReplaySyncAnchors(
  enabled: boolean,
  position: RefObject<number>,
  playedSeconds: RefObject<number>,
  playbackRun: RefObject<number>,
) {
  const [syncAnchors, setSyncAnchors] = useState<CmSyncAnchor[]>([]);
  // 予約のたびに新しい値にして、連打でも最後の操作から待ち直す。
  const [pendingSync, setPendingSync] = useState<object | null>(null);
  const appendCurrentAnchor = useCallback(() => {
    const anchor = {
      positionSeconds: position.current,
      playedSeconds: playedSeconds.current,
      playbackRun: playbackRun.current,
    };
    setSyncAnchors((current) => [...current, anchor]);
  }, [playbackRun, playedSeconds, position]);
  const scheduleSyncAnchor = useCallback(() => setPendingSync({}), []);
  /**
   * 変更理由: 予約は「微調整した位置が動画と合っている」という推測に基づく。待っている間に
   * 別の場所へ移動すると、合っているか分からない移動先が同期点として残り、CM合計を誤らせる。
   */
  const cancelPendingSyncAnchor = useCallback(() => setPendingSync(null), []);
  const recordSyncAnchor = useCallback(() => {
    // 明示的に記録した直後に、同じ位置を予約からもう一度記録しない。
    setPendingSync(null);
    appendCurrentAnchor();
  }, [appendCurrentAnchor]);
  const resetSyncAnchors = useCallback(() => {
    setSyncAnchors([]);
    setPendingSync(null);
  }, []);
  useEffect(() => {
    if (!enabled || pendingSync === null) return;
    // 連打した1秒移動は、最後の操作から待って1点にまとめる。
    const timer = setTimeout(appendCurrentAnchor, SETTLE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [appendCurrentAnchor, enabled, pendingSync]);
  return {
    syncAnchors,
    scheduleSyncAnchor,
    cancelPendingSyncAnchor,
    recordSyncAnchor,
    resetSyncAnchors,
  };
}
