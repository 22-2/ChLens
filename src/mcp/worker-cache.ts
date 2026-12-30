import type { ParsedThread } from "@chlen/chlib";
import { OBJECT_STORE_VERSION, upgradeObjectStore } from "src/app/platform/object-store-schema";

import {
  listByDateDesc,
  matchesQuery,
  openWorkerDatabase,
  type WorkerDatabaseUpgrade,
} from "./worker-db";

/**
 * Chrome拡張のCacheストアをサービスワーカーから扱うための最小リポジトリ。
 *
 * 変更理由: 既存のCacheクラスはUI向けのplatform proxyとTauri分岐を持ち、
 * windowを持たないサービスワーカーからimportできない。保存形式は変えず、
 * ここではIndexedDBの読み書きだけを切り出して、既存ログをそのまま再利用する。
 */
const DATABASE_NAME = "Cache";
const STORE_NAME = "Cache";

export interface WorkerCacheRecord {
  url: string;
  data: string | null;
  parsed: ParsedThread | null;
  last_updated: number | null;
  last_modified: number | null;
  etag: string | null;
  res_length: number | null;
  dat_size: number | null;
  readcgi_ver: number | null;
  title: string | null;
  thread_url: string | null;
  board_url: string | null;
  board_title: string | null;
  kind: string | null;
}

export interface WorkerLogRecord {
  url: string;
  threadUrl: string;
  title: string;
  boardTitle: string;
  resLength: number | null;
  lastUpdated: number;
}

// 変更理由: 画面より先にMCPがDBを開くこともあるため、読み取りだけでも画面と同じ形に揃える。
// 索引を作らずに版だけ上げると、画面側では版が同じと判断されて索引が作られない。
const ensureCacheStore: WorkerDatabaseUpgrade = (database, transaction) =>
  upgradeObjectStore(database, transaction, STORE_NAME);

export async function getWorkerCache(key: string): Promise<WorkerCacheRecord | null> {
  const database = await openWorkerDatabase(DATABASE_NAME, OBJECT_STORE_VERSION, ensureCacheStore);
  try {
    const record = (await database.get(STORE_NAME, key)) as WorkerCacheRecord | undefined;
    return record ?? null;
  } finally {
    database.close();
  }
}

export async function putWorkerCache(record: WorkerCacheRecord): Promise<void> {
  const database = await openWorkerDatabase(DATABASE_NAME, OBJECT_STORE_VERSION, ensureCacheStore);
  try {
    await database.put(STORE_NAME, {
      ...record,
      // IndexedDBへNULを保存すると既存のCache.putと挙動がずれるため、同じ置換を行う。
      data: record.data?.replaceAll("\u0000", " ") ?? null,
    });
  } finally {
    database.close();
  }
}

function toLogRecord(record: WorkerCacheRecord): WorkerLogRecord {
  return {
    url: record.url,
    // 古いログにはthread_urlがないため、既存Cacheと同じくdatキーを代替にする。
    threadUrl: record.thread_url ?? record.url,
    title: record.title ?? "",
    boardTitle: record.board_title ?? "",
    resLength: record.res_length,
    lastUpdated: record.last_updated ?? 0,
  };
}

export async function listWorkerLogs(query: string, limit: number): Promise<WorkerLogRecord[]> {
  const needle = query.trim().toLowerCase();
  const records = await listByDateDesc<WorkerCacheRecord>(
    DATABASE_NAME,
    STORE_NAME,
    {
      // 変更理由: 閲覧ログの一覧は最終取得日時の降順が正のため、
      // Cacheストアのlast_updatedインデックスを直接走査する。
      indexName: "last_updated",
      limit,
      matches: (record) => {
        if (record.kind !== "thread") return false;
        if (!needle) return true;
        const data = record.data ?? "";
        const parsed = record.parsed ? JSON.stringify(record.parsed) : "";
        return matchesQuery(
          `${record.title ?? ""}\n${record.thread_url ?? ""}\n${data}\n${parsed}`,
          needle,
        );
      },
    },
    OBJECT_STORE_VERSION,
    ensureCacheStore,
  );

  return records.map(toLogRecord);
}
