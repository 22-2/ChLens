import { createLogger } from "src/app/logger";

const logger = createLogger("view/browser");

/** Sikiの板ごとの `read.db` から取り出した、スレ1件分の既読位置。 */
export interface SikiReadRecord {
  /** スレのID（read.db の `k`）。 */
  threadKey: string;
  /** 最後に読んだレス番号（`cr`）。 */
  currentRead: number;
  /** 最後に読んだ時刻（ミリ秒、`l`）。無ければ null。 */
  lastReadAt: number | null;
}

interface RawReadRecord {
  id: string;
  threadKey: string;
  currentRead: number | null;
  lastReadAt: number | null;
  updatedAt: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function toNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** NeDBは更新時刻を `{ "$$date": ミリ秒 }` の形で持つ。 */
function readUpdatedAt(value: Record<string, unknown>): number | null {
  const updatedAt = value.updatedAt;
  return isRecord(updatedAt) ? toNumber(updatedAt.$$date) : null;
}

function toRawRecord(value: Record<string, unknown>): RawReadRecord | null {
  const id = typeof value._id === "string" ? value._id : null;
  const threadKey = typeof value.k === "string" ? value.k : null;
  if (!id || !threadKey) return null;
  const lastReadAt = toNumber(value.l);
  return {
    id,
    threadKey,
    currentRead: toNumber(value.cr),
    lastReadAt,
    updatedAt: readUpdatedAt(value) ?? lastReadAt ?? 0,
  };
}

/**
 * Sikiの `read.db`（1行1JSONの追記型ファイル）を読み、スレごとの最新の既読位置を返す。
 * 変更理由: このファイルは更新のたびに同じ `_id` の行が末尾へ足されるため、
 * 先頭から読むと古い既読位置を拾う。`_id` ごとに最後の行を採り、`$$deleted` の行は消す。
 * 壊れた行は読み飛ばし、ほかの行の取り込みは続ける。
 */
export function parseSikiReadDb(text: string, sourceName = "read.db"): SikiReadRecord[] {
  const byId = new Map<string, RawReadRecord>();
  let brokenLines = 0;

  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (trimmed === "") continue;

    let value: unknown;
    try {
      value = JSON.parse(trimmed) as unknown;
    } catch {
      brokenLines += 1;
      continue;
    }
    if (!isRecord(value)) {
      brokenLines += 1;
      continue;
    }

    if (value.$$deleted === true) {
      if (typeof value._id === "string") byId.delete(value._id);
      continue;
    }
    const raw = toRawRecord(value);
    if (raw) byId.set(raw.id, raw);
  }

  if (brokenLines > 0) {
    logger.error("[Siki既読] 解析できない行を読み飛ばしました", { sourceName, brokenLines });
  }

  // 同じスレに複数の `_id` がある場合は、更新が新しい行を採る。
  const latestByThread = new Map<string, RawReadRecord>();
  for (const raw of byId.values()) {
    const current = latestByThread.get(raw.threadKey);
    if (!current || raw.updatedAt >= current.updatedAt) latestByThread.set(raw.threadKey, raw);
  }

  const records: SikiReadRecord[] = [];
  for (const raw of latestByThread.values()) {
    // 開いただけで1レスも読んでいないスレ（cr が無いか 0 以下）は、既読として引き継がない。
    if (raw.currentRead === null || raw.currentRead <= 0) continue;
    records.push({
      threadKey: raw.threadKey,
      currentRead: Math.trunc(raw.currentRead),
      lastReadAt: raw.lastReadAt,
    });
  }
  return records;
}
