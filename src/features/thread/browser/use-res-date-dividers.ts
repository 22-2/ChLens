import { useMemo } from "react";
import { buildResDateDividers } from "src/features/thread/domain/res-date-dividers";

interface DatedRes {
  num: number;
  date?: string;
  other?: string;
}

/**
 * コンパクト表示のときだけ、日付が変わる位置の区切りを求める。
 * 変更理由: コンパクト表示はレスごとの日付を省くため。区切りは表示中のレスの並びで決め、
 * フィルタで絞り込んだときも各日の最初のレスの上に付く。
 */
export function useResDateDividers(
  responses: readonly DatedRes[],
  enabled: boolean,
): ReadonlyMap<number, string> | null {
  return useMemo(() => (enabled ? buildResDateDividers(responses) : null), [enabled, responses]);
}
