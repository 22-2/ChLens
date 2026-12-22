import { createLogger } from "src/app/logger";

import type {
  ArchiveReplayOverlayEvent,
  ArchiveReplayOverlayEventBus,
} from "../platform/archive-replay-events";

const logger = createLogger("archive-replay");

/** 初期接続の完了後に最新のシークだけを送り、古い接続先を更新しない。 */
export async function publishOverlaySeek(
  ready: Promise<void>,
  bus: ArchiveReplayOverlayEventBus,
  event: Extract<ArchiveReplayOverlayEvent, { type: "seek" }>,
  isCurrent: () => boolean,
): Promise<void> {
  try {
    await ready;
    if (isCurrent()) await bus.publish(event);
  } catch (error: unknown) {
    logger.error("Overlayのシーク通知に失敗しました", error);
  }
}
