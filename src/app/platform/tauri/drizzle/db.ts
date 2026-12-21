import Database from "@tauri-apps/plugin-sql";
import { drizzle } from "drizzle-orm/sqlite-proxy";
import { isViewerBuild, VIEWER_DB_FILE_NAME } from "src/app/build-flags";
import { createLogger } from "src/app/logger";
import { runMigrations, type SqlPluginDatabase } from "src/app/platform/tauri/drizzle/migrations";

const logger = createLogger("TauriDrizzle");

type ProxyMethod = "run" | "all" | "get" | "values";

interface TauriDrizzleContext {
  db: ReturnType<typeof drizzle>;
  raw: SqlPluginDatabase;
}

// 変更理由: 閲覧専用ビルドは同梱ログ入りの別DBを使い、通常版の利用者データと混ざらないようにする。
const DB_FILE_NAME = isViewerBuild ? VIEWER_DB_FILE_NAME : "chlens.db";

let dbContextPromise: Promise<TauriDrizzleContext> | null = null;
let dbContextError: Error | null = null;

/**
 * 開くSQLiteの接続文字列を返す。
 *
 * E2E用ビルドで保存先が差し替えられているときは、普段使いのDBを読み書きしないよう
 * その絶対パスで開く。tauri-plugin-sql は相対パスだけをアプリの設定フォルダーへ結合する。
 */
async function resolveConnectionString(): Promise<string> {
  const { invoke } = await import("@tauri-apps/api/core");
  const overrideDir = await invoke<string | null>("data_dir_override");
  if (overrideDir == null) return `sqlite:${DB_FILE_NAME}`;
  logger.warn(`E2E用の保存先のSQLiteを開きます: ${overrideDir}`);
  return `sqlite:${overrideDir}/${DB_FILE_NAME}`;
}

async function createContext(): Promise<TauriDrizzleContext> {
  logger.debug("SQLite contextの初期化開始");
  const connectionString = await resolveConnectionString();

  // Why: Tauri plugin が完全に初期化されるまで待機。prodビルドでは
  // タイミングの問題が起きるため、最大3回までリトライ
  const maxRetries = 3;
  let lastError: Error | null = null;

  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      // 初回は50ms、その後は累積待機
      const waitMs = attempt === 1 ? 50 : 100 * attempt;
      await new Promise((resolve) => setTimeout(resolve, waitMs));

      logger.debug(`Database.load試行 (${attempt}/${maxRetries})`);
      const raw = (await Database.load(connectionString)) as SqlPluginDatabase;
      logger.debug("Database.load成功");

      await runMigrations(raw);

      const db = drizzle(async (query, params, method) => {
        const bindValues = (params ?? []) as unknown[];
        if ((method as ProxyMethod) === "run") {
          await raw.execute(query, bindValues);
          return { rows: [] };
        }

        const rows = await raw.select<Record<string, unknown>>(query, bindValues);
        // Drizzle sqlite-proxy は rows を unknown[][] (配列の配列) として期待する。
        // Tauri SQL は名前付きオブジェクトで返すため、Object.values で変換する。
        // Object.values の順序は SQLite が返すカラム順と一致する。
        return { rows: rows.map((row) => Object.values(row)) };
      });

      logger.debug("SQLite context初期化完了");
      return { db, raw };
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
      logger.warn(`Database.load失敗 (試行 ${attempt}/${maxRetries}): ${lastError.message}`);

      if (attempt === maxRetries) {
        const message = `Database.load全リトライ失敗 (${attempt}回試行): ${lastError.message}`;
        logger.error(message);
        throw new Error(message, { cause: err });
      }
    }
  }

  // 到達しないはずだが、念のため
  throw lastError || new Error("SQLite初期化失敗（予期しないエラー）");
}

export async function getTauriDrizzleContext(): Promise<TauriDrizzleContext> {
  // Why: 前回の初期化で失敗していた場合、キャッシュされたエラーを再スロー
  if (dbContextError != null) {
    logger.debug("前回のSQLite初期化エラーを再スロー", dbContextError);
    throw dbContextError;
  }

  if (dbContextPromise == null) {
    dbContextPromise = createContext().catch((err) => {
      // Why: エラーを保存して、次回呼び出し時に同じエラーを再スロー（重複初期化を防止）
      dbContextError = err instanceof Error ? err : new Error(String(err));
      throw dbContextError;
    });
  }
  return dbContextPromise;
}
