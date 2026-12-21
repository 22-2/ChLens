import { createLogger } from "src/app/logger";
import type { LogSearchPreview } from "src/core/storage/Cache";
import { container } from "src/service-container/index";
import {
  addHistoryResponsePreview,
  type HistoryResponsePreview,
} from "src/view/browser/utils/history-response-previews";
import { findSearchMatchRanges } from "src/view/browser/utils/search-highlight";
import { matchesSearchQuery, normalizeSearchText } from "src/view/browser/utils/search-normalize";

const logger = createLogger("view/browser");

/** 1つのスレについて、本文がどの検索語に一致したか。 */
export interface BodyMatchResult {
  terms: Set<string>;
  preview: LogSearchPreview | null;
  previewQuery: string;
  previews: HistoryResponsePreview[];
}

export interface ScannedLog {
  threadUrl: string;
  /** 本文が保存されていないログは null。 */
  responses: Array<{ number: number; text: string }> | null;
}

export function createEmptyBodyMatch(): BodyMatchResult {
  return { terms: new Set<string>(), preview: null, previewQuery: "", previews: [] };
}

/**
 * 本文に検索語のどれかを含むログのキー。保存先が絞り込みに対応していなければ null。
 * 絞り込みに失敗したときも、検索自体は止めずに全ログを調べる側へ戻す。
 *
 * 変更理由: ログが数万件あると、全ログの本文を1件ずつ読んで判定するだけで数分かかる。
 * 語を含むログを保存先で先に絞れるときは、そのログだけ本文を読めば済む。
 */
export async function findCandidateLogUrls(
  contentTerms: readonly string[],
): Promise<Set<string> | null> {
  const needles = [
    ...new Set(contentTerms.map((term) => normalizeSearchText(term.trim())).filter(Boolean)),
  ];
  try {
    const urls = await container.threadLog.findLogUrlsByNormalizedText(needles);
    return urls ? new Set(urls) : null;
  } catch (error) {
    logger.error("本文検索の絞り込みに失敗したため、全ログを調べます", error);
    return null;
  }
}

/** 読み出した本文を検索語と突き合わせ、スレごとの結果へ足す。プレビューは最初の一致の前後を使う。 */
export function addScannedLogResults(
  results: Map<string, BodyMatchResult>,
  scanned: readonly ScannedLog[],
  keyOf: (threadUrl: string) => string,
  contentTerms: readonly string[],
  positiveContentTerms: ReadonlySet<string>,
): void {
  for (const log of scanned) {
    if (log.responses === null) continue;
    const key = keyOf(log.threadUrl);
    const result = results.get(key) ?? createEmptyBodyMatch();
    for (const response of log.responses) {
      for (const term of contentTerms) {
        if (!matchesSearchQuery(response.text, term)) continue;
        result.terms.add(term);
        if (positiveContentTerms.has(term))
          addHistoryResponsePreview(result.previews, response, term);
        if (!result.preview && positiveContentTerms.has(term)) {
          const match = findSearchMatchRanges(response.text, term)[0];
          const start = Math.max(0, (match?.start ?? 0) - 64);
          const end = Math.min(response.text.length, (match?.end ?? 0) + 112);
          result.preview = {
            responseNumber: response.number,
            text: `${start > 0 ? "…" : ""}${response.text.slice(start, end)}${end < response.text.length ? "…" : ""}`,
          };
          result.previewQuery = term;
        }
      }
    }
    results.set(key, result);
  }
}
