import {
  createBoardTitleRequest,
  getBoardNetwork,
  parseBoardResponseLimit,
} from "packages/chlib/src/index";
import { createLogger } from "src/app/logger";
import {
  type BoardSettingFetcher,
  createBoardSettingFetcher,
} from "src/core/board/BoardSettingFetcher";

const logger = createLogger("core/board");

/** 選択した板の設定からレス上限を求める。取得と共有は BoardSettingFetcher に任せる。 */
export function createBoardResponseLimitService(
  settingFetcher: BoardSettingFetcher = createBoardSettingFetcher(),
) {
  async function get(threadUrl: string): Promise<number | null> {
    const network = getBoardNetwork(threadUrl);
    // 5ch系とエッヂは従来1000で満了する。可変の互換板・したらばは推測しない。
    const knownDefault = ["5ch", "bbspink", "eddibb"].includes(network) ? 1000 : null;
    const request = createBoardTitleRequest(threadUrl);
    if (!request) return null;
    try {
      const body = await settingFetcher.fetch(request);
      return parseBoardResponseLimit(body, request.source) ?? knownDefault;
    } catch (error) {
      logger.error("板のレス上限を取得できませんでした", { url: request.url, error });
      return knownDefault;
    }
  }
  async function getWriteLimits(
    threadUrl: string,
    force = false,
  ): Promise<{
    messageBytes: number | null;
    lines: number | null;
    lineLength: number | null;
    lineUnit: "bytes" | "characters";
  } | null> {
    const request = createBoardTitleRequest(threadUrl);
    if (!request) return null;
    try {
      const text = await settingFetcher.fetch(request, { force });
      const values = new Map(
        text.split(/\r?\n/).map((line) => {
          const index = line.indexOf("=");
          return index < 0 ? ["", ""] : [line.slice(0, index).trim(), line.slice(index + 1).trim()];
        }),
      );
      const positive = (key: string) => {
        const n = Number(values.get(key));
        return Number.isInteger(n) && n > 0 && n <= 1_000_000 ? n : null;
      };
      const explicitLines = positive("BBS_MAX_LINES");
      const nativeLines = positive("BBS_LINE_NUMBER");
      const host = new URL(request.url).hostname;
      // したらばの表示行数は投稿上限ではないため、上限として扱わない。
      const lines =
        explicitLines ??
        (host.includes("shitaraba")
          ? null
          : nativeLines === null
            ? null
            : Math.min(nativeLines * 2, 1_000_000));
      const chars = positive("BBS_MAX_LINE_CHARS");
      const bytes = positive("BBS_MAX_LINE_BYTES");
      const unit = values.get("BBS_MAX_LINE_UNIT")?.toLowerCase();
      const generic =
        unit === "bytes" || unit === "chars" || unit === "characters"
          ? positive("BBS_MAX_LINE_LENGTH")
          : null;
      return {
        messageBytes: positive("BBS_MESSAGE_COUNT"),
        lines,
        lineLength: chars ?? bytes ?? generic,
        lineUnit: chars || (!bytes && unit !== "bytes") ? "characters" : "bytes",
      };
    } catch (error) {
      logger.error("板の投稿上限を取得できませんでした", { url: request.url, error });
      return null;
    }
  }
  return { get, getWriteLimits };
}
