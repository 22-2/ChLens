import type { IRes } from "src/service-container";

/** 日付を年月日だけで比較し、読めない日付は同一人物と推定しない。 */
function postingDay(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const match = /(?:^|\D)(\d{4})\/(\d{1,2})\/(\d{1,2})(?!\d)/.exec(value);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  )
    return null;
  return `${year}/${month}/${day}`;
}

/** 1番の投稿と同日・同一IDのレスをスレ主として示す。 */
export function isThreadStarter(res: IRes, first: unknown): boolean {
  if (res.num === 1) return true;
  if (!first || typeof first !== "object" || !("id" in first)) return false;
  const starter = first as { id?: unknown; date?: unknown; other?: unknown };
  const id = typeof starter.id === "string" ? starter.id.trim() : "";
  // 共有値として使われるID非表示の印は、複数人をスレ主と誤認するため照合しない。
  if (!id || id === "0" || id.startsWith("???") || res.id?.trim() !== id) return false;
  const day = postingDay(starter.date || starter.other);
  return day !== null && day === postingDay(res.date || res.other);
}
