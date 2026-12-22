import { type RefObject, useCallback, useEffect, useState } from "react";

import type { CmSyncAnchor } from "../domain/sync-anchors";

/** 再生位置の微調整が落ち着いた時点を、動画との同期点として記録する。 */
export function useReplaySyncAnchors(
  enabled: boolean,
  position: RefObject<number>,
  playedSeconds: RefObject<number>,
  playbackRun: RefObject<number>,
) {
  const [syncAnchors, setSyncAnchors] = useState<CmSyncAnchor[]>([]);
  const [syncRevision, setSyncRevision] = useState(0);
  const recordSyncAnchor = useCallback(() => {
    const anchor = {
      positionSeconds: position.current,
      playedSeconds: playedSeconds.current,
      playbackRun: playbackRun.current,
    };
    setSyncAnchors((current) => [...current, anchor]);
  }, [playbackRun, playedSeconds, position]);
  const resetSyncAnchors = useCallback(() => {
    setSyncAnchors([]);
    setSyncRevision(0);
  }, []);
  useEffect(() => {
    if (!enabled || syncRevision === 0) return;
    // 連打した1秒移動は、最後の操作から5秒待って1点にまとめる。
    const timer = setTimeout(recordSyncAnchor, 5_000);
    return () => clearTimeout(timer);
  }, [enabled, recordSyncAnchor, syncRevision]);
  return { syncAnchors, setSyncRevision, recordSyncAnchor, resetSyncAnchors };
}
