/**
 * 閲覧専用ビルドに同梱するSQLite DBを、Sikiのlogフォルダから作る。
 *
 * 使い方: node scripts/build-viewer-db.ts --out <出力DB> <logフォルダ>...
 *
 * 変更理由: 閲覧専用ビルドはログを取り込んだ状態で配布するため、利用者が実行時に取り込むのではなく、
 * ビルド時に1回だけ取り込んでDBファイルにする。取り込みの判断（版違いの集約・既読の引き継ぎ）は
 * アプリの取り込みコマンドと同じ `importSikiFolder` を使い、保存先だけをこのスクリプトが用意する。
 * 複数のフォルダを1回で渡すと、フォルダをまたいだ重複と既読も一度に解決できる。
 */
import { existsSync, readdirSync, rmSync, statSync } from "node:fs";
import { basename, join, relative, resolve } from "node:path";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { pathToFileURL } from "node:url";

import { createServer } from "vite";

const REPO_ROOT = resolve(import.meta.dirname, "..");
const COMMIT_INTERVAL = 500;

interface Args {
  out: string;
  inputs: string[];
}

function parseArgs(argv: string[]): Args {
  const inputs: string[] = [];
  let out = "";
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--out") {
      out = argv[(index += 1)] ?? "";
    } else if (arg) {
      inputs.push(arg);
    }
  }
  if (!out || inputs.length === 0) {
    throw new Error("使い方: node scripts/build-viewer-db.ts --out <出力DB> <logフォルダ>...");
  }
  return { out: resolve(out), inputs: inputs.map((input) => resolve(input)) };
}

function* walk(dir: string): Generator<string> {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) yield* walk(path);
    else yield path;
  }
}

/** アプリ本体と同じ `src/` などの別名でTypeScriptを読み込むため、Viteのサーバー側変換を使う。 */
async function createLoader() {
  const vite = await createServer({
    root: REPO_ROOT,
    configFile: false,
    logLevel: "error",
    appType: "custom",
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true },
    resolve: {
      alias: {
        src: resolve(REPO_ROOT, "src"),
        packages: resolve(REPO_ROOT, "packages"),
        "@chlen/chlib": resolve(REPO_ROOT, "packages/chlib/src/index.ts"),
      },
    },
    define: { __CHLENS_BUILD_INFO__: "{}" },
  });
  return vite;
}

async function main(): Promise<void> {
  const { out, inputs } = parseArgs(process.argv.slice(2));
  for (const input of inputs) {
    if (!existsSync(input)) throw new Error(`フォルダが見つかりません: ${input}`);
  }

  const vite = await createLoader();
  try {
    const { importSikiFolder } = (await vite.ssrLoadModule(
      "/src/view/browser/utils/siki-folder-import.ts",
    )) as typeof import("../src/view/browser/utils/siki-folder-import.ts");
    const { runMigrations } = (await vite.ssrLoadModule(
      "/src/app/platform/tauri/drizzle/migrations.ts",
    )) as typeof import("../src/app/platform/tauri/drizzle/migrations.ts");
    const { VIEWER_BOARDS_DDL, VIEWER_INDEX_DDL, VIEWER_LOG_TEXT_DDL } = (await vite.ssrLoadModule(
      "/src/app/platform/tauri/drizzle/viewer-schema.ts",
    )) as typeof import("../src/app/platform/tauri/drizzle/viewer-schema.ts");
    const { normalizeSearchText } = (await vite.ssrLoadModule(
      "/src/view/browser/utils/search-normalize.ts",
    )) as typeof import("../src/view/browser/utils/search-normalize.ts");
    const { stripHtml } = (await vite.ssrLoadModule(
      "/src/core/util/strip-html.ts",
    )) as typeof import("../src/core/util/strip-html.ts");
    const { ChURL, normalizeReadStateUrl } = (await vite.ssrLoadModule(
      "/packages/chlib/src/index.ts",
    )) as typeof import("../packages/chlib/src/index.ts");

    // 既存のDBを残すと古い取り込みが混ざるため、毎回作り直す。
    for (const suffix of ["", "-wal", "-shm", "-journal"])
      rmSync(`${out}${suffix}`, { force: true });
    const db = new DatabaseSync(out);
    // 変更理由: 作成中は途中で壊れても作り直せるので、書き込みの待ちを省いて速くする。
    db.exec("PRAGMA journal_mode = OFF; PRAGMA synchronous = OFF;");
    await runMigrations({
      execute: async (query, values = []) => db.prepare(query).run(...(values as SQLInputValue[])),
      select: async <T>(query: string, values: unknown[] = []) =>
        db.prepare(query).all(...(values as SQLInputValue[])) as T[],
    });
    db.exec(VIEWER_BOARDS_DDL);
    db.exec(VIEWER_LOG_TEXT_DDL);

    const insertLog = db.prepare(`
      INSERT OR REPLACE INTO cache
        (url, data, parsed_json, last_updated, res_length, title, thread_url, board_url, board_title, kind)
      VALUES (?, NULL, ?, ?, ?, ?, ?, ?, ?, 'thread')
    `);
    const insertLogText = db.prepare(
      "INSERT OR REPLACE INTO viewer_log_text (url, body) VALUES (?, ?)",
    );
    const toMessage = (response: object): string => {
      const { message } = response as { message?: unknown };
      return typeof message === "string" ? message : "";
    };
    // 本文検索の絞り込み用に、検索と同じ正規化（Cache の本文走査と同じHTML除去）をした全文を作る。
    const toSearchText = (responses: readonly object[]): string =>
      responses
        .map((response) =>
          normalizeSearchText(stripHtml(toMessage(response)).replace(/\r\n?/gu, "\n")),
        )
        .join("\n");

    const selectBoardUrl = db.prepare("SELECT board_url FROM cache WHERE url = ?");
    const upsertReadState = db.prepare(`
      INSERT OR REPLACE INTO read_state (url, last, read, received, offset, date, board_url)
      VALUES (?, ?, ?, ?, NULL, ?, ?)
    `);
    const selectReadState = db.prepare(
      "SELECT url, last, read, received, date FROM read_state WHERE url = ?",
    );

    // 既読DBのキーは、アプリの既読保存（tauriReadStateRepository）と同じ正規化で作る。
    const readStateKey = (url: string): string => {
      const original = new ChURL(url);
      original.hash = "";
      return new ChURL(normalizeReadStateUrl(original.href)).href;
    };

    let pendingWrites = 0;
    db.exec("BEGIN");
    const countWrite = (): void => {
      pendingWrites += 1;
      if (pendingWrites % COMMIT_INTERVAL === 0) {
        db.exec("COMMIT; BEGIN");
      }
    };

    const files = [];
    for (const input of inputs) {
      const rootName = basename(input);
      for (const path of walk(input)) {
        const stat = statSync(path);
        files.push({
          path: `${rootName}/${relative(input, path).replaceAll("\\", "/")}`,
          size: stat.size,
          lastModified: stat.mtimeMs,
          text: async () => (await import("node:fs/promises")).readFile(path, "utf8"),
        });
      }
    }
    console.log(`対象ファイル: ${files.length}件（${inputs.length}フォルダ）`);

    const started = Date.now();
    const result = await importSikiFolder(files, {
      onProgress: ({ phase, done, total }) => {
        if (done % 1000 === 0 || done === total) {
          console.log(`  ${phase === "threads" ? "スレ" : "既読ファイル"} ${done}/${total}`);
        }
      },
      deps: {
        // この DB は作り直すので、取り込み前のログはない。保存済みの照合は取り込み中に増えた分だけ使う。
        listLogs: async () =>
          (
            db
              .prepare(
                "SELECT url, thread_url, title, board_url, board_title, res_length, dat_size, last_updated FROM cache WHERE kind = 'thread'",
              )
              .all() as Array<Record<string, string | number | null>>
          ).map((row) => ({
            url: String(row.url),
            threadUrl: String(row.thread_url),
            title: String(row.title ?? ""),
            boardUrl: String(row.board_url ?? ""),
            boardTitle: String(row.board_title ?? ""),
            resLength: (row.res_length as number | null) ?? null,
            datSize: null,
            lastUpdated: Number(row.last_updated),
            isHttps: String(row.url).startsWith("https:"),
          })),
        // Cache.saveImportedLog と同じ列の組み合わせで保存する。変更するときは両方を揃える。
        saveLog: async (log) => {
          insertLog.run(
            log.key,
            JSON.stringify({ title: log.title, res: log.responses }),
            log.lastUpdated ?? Date.now(),
            log.responses.length,
            log.title,
            log.threadUrl,
            log.boardUrl,
            log.boardTitle ?? null,
          );
          insertLogText.run(log.key, toSearchText(log.responses));
          countWrite();
        },
        getReadState: async (url) => {
          const row = selectReadState.get(readStateKey(url)) as
            | { last: number; read: number; received: number; date: number | null }
            | undefined;
          return row ? { url, ...row, date: row.date ?? undefined } : undefined;
        },
        setReadState: async (readState) => {
          const boardRow = selectBoardUrl.get(readState.url) as { board_url: string } | undefined;
          const boardUrl = boardRow?.board_url ?? "";
          upsertReadState.run(
            readStateKey(readState.url),
            readState.last,
            readState.read,
            readState.received,
            readState.date ?? null,
            boardUrl ? readStateKey(boardUrl) : "",
          );
          countWrite();
        },
      },
    });

    // 板ごとのスレ数と最終更新を集計して、板一覧の元にする。
    const boardStats = db.prepare(
      "SELECT COUNT(*) AS thread_count, MAX(last_updated) AS last_updated FROM cache WHERE kind = 'thread' AND board_url = ?",
    );
    const upsertBoard = db.prepare(`
      INSERT INTO viewer_boards (board_url, title, category, thread_count, last_updated)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(board_url) DO NOTHING
    `);
    for (const board of result.boards) {
      const stats = boardStats.get(board.boardUrl) as {
        thread_count: number;
        last_updated: number;
      };
      upsertBoard.run(
        board.boardUrl,
        board.title,
        board.hostDir,
        stats.thread_count,
        stats.last_updated ?? 0,
      );
    }
    db.exec("COMMIT");
    // 一覧用の被覆インデックスは、データを入れ終えてから作ると速い。
    for (const ddl of VIEWER_INDEX_DDL) db.exec(ddl);
    db.exec("VACUUM");
    db.close();

    const seconds = Math.round((Date.now() - started) / 1000);
    console.log(
      JSON.stringify(
        {
          ...result,
          boards: result.boards.length,
          failures: result.failures.length,
          unreadableFiles: result.unreadableFiles.length,
          seconds,
          dbBytes: statSync(out).size,
        },
        null,
        2,
      ),
    );
    if (result.failures.length > 0) {
      console.error("取り込めなかったファイル（先頭20件）:");
      for (const failure of result.failures.slice(0, 20)) {
        console.error(`  ${failure.path}: ${failure.message}`);
      }
      process.exitCode = 1;
    }
    console.log(`出力: ${pathToFileURL(out).pathname}`);
  } finally {
    await vite.close();
  }
}

await main();
