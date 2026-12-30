/**
 * オブジェクトストアのDBの版と索引の定義。
 * 画面（IndexedDBObjectStore）とMCPのサービスワーカー（worker-cache）が同じDBを開く。
 * 版が食い違うと古い側がDBを開けず、索引が食い違うと先に開いた側の形で固定されるため、
 * 定義をここだけに置く。ワーカーからも読めるよう、windowやログに依存するものはimportしない。
 */
export const OBJECT_STORE_VERSION = 3;

/** 既存ストアにも後から足せる索引。レコードに無いキーは索引へ入らない。 */
const STORE_INDEXES = [
  { name: "last_updated", keyPath: "last_updated" },
  { name: "last_modified", keyPath: "last_modified" },
  // 変更理由: スレログ削除で本文を読まずに対象キーだけ引くため、スレURLの索引を持つ。
  { name: "thread_url", keyPath: "thread_url" },
] as const;

/** DBの作成時・版を上げるときに、ストアと足りない索引を作る。 */
export function upgradeObjectStore(
  database: IDBDatabase,
  transaction: IDBTransaction,
  storeName: string,
): void {
  const store = database.objectStoreNames.contains(storeName)
    ? transaction.objectStore(storeName)
    : database.createObjectStore(storeName, { keyPath: "url" });
  // 変更理由: 索引の追加は既存ストアでも行い、古いDBを開いたときだけ
  // 全レコードを走査して索引を作る。レコード側に無いキーは空の索引になる。
  for (const { name, keyPath } of STORE_INDEXES) {
    if (!store.indexNames.contains(name)) store.createIndex(name, keyPath, { unique: false });
  }
}
