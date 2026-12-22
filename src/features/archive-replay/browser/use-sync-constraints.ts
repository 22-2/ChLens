import { useEffect, useMemo } from "react";
import { createLogger } from "src/app/logger";

import { type CmSyncAnchor, constraintsFromSyncAnchors } from "../domain/sync-anchors";

const logger = createLogger("archive-replay");

export function useSyncConstraints(anchors: readonly CmSyncAnchor[]) {
  const result = useMemo(() => constraintsFromSyncAnchors(anchors), [anchors]);
  useEffect(() => {
    if (result.invalidPairs.length) {
      logger.error("同期点からCM合計を計算できませんでした", { invalidPairs: result.invalidPairs });
    }
  }, [result]);
  return result;
}
