import "fake-indexeddb/auto";

import { deleteDB, openDB } from "idb";
import { IndexedDBObjectStore } from "src/app/platform/indexeddb-object-store";
import { getWorkerCache, listWorkerLogs, putWorkerCache } from "src/mcp/worker-cache";
import { afterEach, describe, expect, it } from "vite-plus/test";

const RECORD = {
  url: "https://example.com/board/dat/1.dat",
  data: "本文",
  parsed: null,
  last_updated: 1,
  last_modified: null,
  etag: null,
  res_length: 1,
  dat_size: null,
  readcgi_ver: null,
  title: "架空のスレ",
  thread_url: "https://example.com/test/read.cgi/board/1/",
  board_url: null,
  board_title: "架空の板",
  kind: "thread",
};

async function indexNames(): Promise<string[]> {
  const database = await openDB("Cache");
  try {
    return [...database.transaction("Cache").store.indexNames];
  } finally {
    database.close();
  }
}

/** 画面側は接続を使い回すため、DBを消す前に閉じる。 */
function closeScreenConnections(): void {
  const { dbCache } = IndexedDBObjectStore as unknown as { dbCache: Map<string, IDBDatabase> };
  for (const database of dbCache.values()) database.close();
  dbCache.clear();
}

describe("MCPからのログの読み書き", () => {
  afterEach(async () => {
    closeScreenConnections();
    await deleteDB("Cache");
  });

  it("画面が保存したログを検索して読める", async () => {
    await new IndexedDBObjectStore("Cache").put(RECORD);

    expect(await listWorkerLogs("架空", 10)).toHaveLength(1);
    expect((await getWorkerCache(RECORD.url))?.title).toBe("架空のスレ");
  });

  it("MCPが先に空のDBを開いても、画面がそのまま使える", async () => {
    expect(await listWorkerLogs("", 10)).toEqual([]);
    await putWorkerCache(RECORD);

    expect(await new IndexedDBObjectStore("Cache").get(RECORD.url)).toMatchObject({ data: "本文" });
    expect(await indexNames()).toEqual(["last_modified", "last_updated", "thread_url"]);
  });

  it("版2のDBをMCPが先に開いても、ログを残したまま索引を足す", async () => {
    const old = await openDB("Cache", 2, {
      upgrade(database) {
        const store = database.createObjectStore("Cache", { keyPath: "url" });
        store.createIndex("last_updated", "last_updated");
        store.createIndex("last_modified", "last_modified");
      },
    });
    await old.put("Cache", RECORD);
    old.close();

    expect(await listWorkerLogs("架空", 10)).toHaveLength(1);
    expect(await indexNames()).toContain("thread_url");
  });
});
