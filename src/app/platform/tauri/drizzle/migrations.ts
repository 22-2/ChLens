/**
 * SQLiteのテーブル定義と追加移行。
 * 変更理由: アプリ（tauri-plugin-sql）と、閲覧専用ビルドが事前にDBを作るNodeスクリプトの双方が
 * 同じ定義を使えるよう、接続に依存しない形で分けた。接続は execute/select だけを求める。
 */
export interface SqlPluginDatabase {
  execute(query: string, bindValues?: unknown[]): Promise<unknown>;
  select<T>(query: string, bindValues?: unknown[]): Promise<T[]>;
}

/**
 * 既存テーブルに列を冪等に追加する。
 * 列が既に存在する場合 SQLite は "duplicate column name" エラーを投げるため、握りつぶす。
 */
async function addColumnIfMissing(
  raw: SqlPluginDatabase,
  table: string,
  column: string,
  type: string,
): Promise<void> {
  const cols = await raw.select<{ name: string }>(`PRAGMA table_info(${table})`);
  if (cols.some((col) => col.name === column)) {
    return;
  }
  await raw.execute(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
}

export async function runMigrations(raw: SqlPluginDatabase): Promise<void> {
  await raw.execute(`
    CREATE TABLE IF NOT EXISTS cache (
      url TEXT PRIMARY KEY,
      data TEXT,
      parsed_json TEXT,
      last_updated INTEGER NOT NULL,
      last_modified INTEGER,
      etag TEXT,
      res_length INTEGER,
      dat_size INTEGER,
      readcgi_ver INTEGER,
      expired INTEGER,
      fetched_after_expired INTEGER,
      title TEXT,
      thread_url TEXT,
      board_url TEXT,
      board_title TEXT,
      kind TEXT
    )
  `);
  // 変更理由: 閲覧ログ機能のメタ列を、既存DBにも後付けで追加する。
  // SQLite は ADD COLUMN IF NOT EXISTS 非対応のため、重複エラーは無視する。
  await addColumnIfMissing(raw, "cache", "title", "TEXT");
  await addColumnIfMissing(raw, "cache", "thread_url", "TEXT");
  await addColumnIfMissing(raw, "cache", "board_url", "TEXT");
  await addColumnIfMissing(raw, "cache", "board_title", "TEXT");
  await addColumnIfMissing(raw, "cache", "kind", "TEXT");
  // 変更理由: 既存Tauri利用者にも確定済みのdat落ち状態を追加移行で保持する。
  await addColumnIfMissing(raw, "cache", "expired", "INTEGER");
  // 既存の行は未確認(NULL)のままにし、次に本文を取得できたときに印を付ける。
  await addColumnIfMissing(raw, "cache", "fetched_after_expired", "INTEGER");
  await raw.execute("CREATE INDEX IF NOT EXISTS idx_cache_last_updated ON cache(last_updated)");
  await raw.execute("CREATE INDEX IF NOT EXISTS idx_cache_last_modified ON cache(last_modified)");
  await raw.execute("CREATE INDEX IF NOT EXISTS idx_cache_kind ON cache(kind)");
  // 変更理由: ログ一覧は kind で絞って last_updated の降順に並べる。kind だけの索引では
  // 本文を含む行を読んでから並べ替えるため、ログが増えるほど一覧を開くのが遅くなる。
  await raw.execute(
    "CREATE INDEX IF NOT EXISTS idx_cache_kind_last_updated ON cache(kind, last_updated)",
  );
  // 変更理由: スレログ削除で本文を読まずにスレURLから対象を引くため。
  await raw.execute("CREATE INDEX IF NOT EXISTS idx_cache_thread_url ON cache(thread_url)");

  await raw.execute(`
    CREATE TABLE IF NOT EXISTS history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      url TEXT NOT NULL,
      title TEXT NOT NULL,
      date INTEGER NOT NULL,
      board_title TEXT NOT NULL
    )
  `);
  await raw.execute("CREATE INDEX IF NOT EXISTS idx_history_url ON history(url)");
  await raw.execute("CREATE INDEX IF NOT EXISTS idx_history_title ON history(title)");
  await raw.execute("CREATE INDEX IF NOT EXISTS idx_history_date ON history(date)");

  await raw.execute(`
    CREATE TABLE IF NOT EXISTS read_state (
      url TEXT PRIMARY KEY,
      last INTEGER NOT NULL,
      read INTEGER NOT NULL,
      received INTEGER NOT NULL,
      offset INTEGER,
      date INTEGER,
      board_url TEXT NOT NULL
    )
  `);
  await raw.execute("CREATE INDEX IF NOT EXISTS idx_read_state_board_url ON read_state(board_url)");

  await raw.execute(`
    CREATE TABLE IF NOT EXISTS bbsmenu_cache (
      key TEXT PRIMARY KEY,
      data TEXT NOT NULL,
      last_updated INTEGER NOT NULL
    )
  `);

  await raw.execute(`
    CREATE TABLE IF NOT EXISTS write_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      url TEXT NOT NULL,
      res INTEGER NOT NULL,
      title TEXT NOT NULL,
      name TEXT NOT NULL,
      mail TEXT NOT NULL,
      input_name TEXT NOT NULL,
      input_mail TEXT NOT NULL,
      message TEXT NOT NULL,
      date INTEGER NOT NULL
    )
  `);
  await raw.execute("CREATE INDEX IF NOT EXISTS idx_write_history_url ON write_history(url)");
  await raw.execute("CREATE INDEX IF NOT EXISTS idx_write_history_res ON write_history(res)");
  await raw.execute("CREATE INDEX IF NOT EXISTS idx_write_history_title ON write_history(title)");
  await raw.execute("CREATE INDEX IF NOT EXISTS idx_write_history_date ON write_history(date)");
}
