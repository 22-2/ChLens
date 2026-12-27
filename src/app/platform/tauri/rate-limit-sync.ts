import { createLogger } from "src/app/logger";
import {
  applyRateLimit,
  onRateLimitRecorded,
  type RateLimitRecord,
} from "src/app/platform/rate-limit";
import { isTauriRuntime } from "src/app/platform/runtime";
import { defineTauriEventChannel } from "src/app/platform/tauri/typed-event";

const logger = createLogger("platform");

const rateLimitChannel = defineTauriEventChannel<RateLimitRecord>({
  name: "chlens://rate-limit",
  logLabel: "RateLimit",
  isPayload: (value: unknown): value is RateLimitRecord =>
    typeof value === "object" &&
    value !== null &&
    typeof (value as RateLimitRecord).host === "string" &&
    Number.isFinite((value as RateLimitRecord).until),
});

/**
 * 429の記録を、Tauriの全ての窓で共有する。
 *
 * 変更理由: 制限の記録はWebViewごとのメモリにあり、過去実況窓の一括取得で429になっても
 * 本体の候補スレ取得は続き、本体の書き込みが拒否されても一括取得は続いていた。
 */
export async function startRateLimitSync(): Promise<void> {
  if (!isTauriRuntime()) return;
  onRateLimitRecorded((record) => {
    void rateLimitChannel.emit(record).catch((error: unknown) => {
      logger.error("アクセス制限の記録を他の窓へ通知できませんでした", error);
    });
  });
  try {
    await rateLimitChannel.listen(applyRateLimit);
  } catch (error) {
    logger.error("アクセス制限の通知を購読できませんでした", error);
  }
}
