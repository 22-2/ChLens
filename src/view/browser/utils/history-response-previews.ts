import type { LogSearchPreview } from "src/core/storage/Cache";
import { findSearchMatchRanges } from "src/view/browser/utils/search-highlight";

export interface HistoryResponsePreview {
  preview: LogSearchPreview;
  previewQuery: string;
}

/** 同じレスの複数の一致は一行にまとめ、別のレスはそれぞれ表示する。 */
export function addHistoryResponsePreview(
  previews: HistoryResponsePreview[],
  response: { number: number; text: string },
  term: string,
): void {
  if (previews.some((item) => item.preview.responseNumber === response.number)) return;
  const match = findSearchMatchRanges(response.text, term)[0];
  if (!match) return;
  const start = Math.max(0, match.start - 64);
  const end = Math.min(response.text.length, match.end + 112);
  previews.push({
    preview: {
      responseNumber: response.number,
      text: `${start > 0 ? "…" : ""}${response.text.slice(start, end)}${end < response.text.length ? "…" : ""}`,
    },
    previewQuery: term,
  });
}
