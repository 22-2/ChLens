import { and, asc, desc, eq, inArray, isNull, lt, ne, or, sql } from "drizzle-orm";
import { ChURL, normalizeReadStateUrl } from "packages/chlib/src/index";
import { getTauriDrizzleContext } from "src/app/platform/tauri/drizzle/db";
import {
  bbsMenuCacheTable,
  cacheTable,
  historyTable,
  readStateTable,
  writeHistoryTable,
} from "src/app/platform/tauri/drizzle/schema";
import { type ViewerBoardRow } from "src/app/platform/tauri/drizzle/viewer-schema";
import type { IReadState } from "src/service-container/interfaces";

interface BBSMenuCacheRecord {
  key: string;
  data: string;
  lastUpdated: number;
}

interface CacheRecordInput {
  url: string;
  data: string | null;
  parsed: unknown;
  lastUpdated: number;
  lastModified: number | null;
  etag: string | null;
  resLength: number | null;
  datSize: number | null;
  readcgiVer: number | null;
  expired: boolean | null;
  fetchedAfterExpired?: boolean | null;
  title?: string | null;
  threadUrl?: string | null;
  boardUrl?: string | null;
  boardTitle?: string | null;
  kind?: string | null;
}

interface CacheLogRecord {
  url: string;
  title: string | null;
  threadUrl: string | null;
  boardUrl: string | null;
  boardTitle: string | null;
  resLength: number | null;
  datSize: number | null;
  lastUpdated: number;
  data?: string | null;
  parsed?: string | null;
}

interface HistoryRecord {
  id: number;
  url: string;
  title: string;
  date: number;
  boardTitle: string;
}

interface WriteHistoryRecord {
  id: number;
  url: string;
  res: number;
  title: string;
  name: string;
  mail: string;
  input_name: string;
  input_mail: string;
  message: string;
  date: number;
}

/** 真偽値をSQLiteの整数へ変換する。未確認はNULLのまま保存する。 */
function toNullableFlag(value: boolean | null | undefined): number | null {
  if (value == null) return null;
  return value ? 1 : 0;
}

interface UrlFilterResult {
  original: ChURL;
  replaced: ChURL;
}

function urlFilter(originalUrlStr: string): UrlFilterResult {
  const original = new ChURL(originalUrlStr);
  // 変更理由: 既存の既読DBキーにフラグメントを含めない契約を保つ。
  original.hash = "";
  // 変更理由: 既読DBキーのホスト変換をIndexedDB実装と共通化する。
  const replaced = new ChURL(normalizeReadStateUrl(original.href));

  return { original, replaced };
}

export const tauriBBSMenuCacheRepository = {
  async get(key: string): Promise<BBSMenuCacheRecord | null> {
    const { db } = await getTauriDrizzleContext();
    const rows = await db
      .select()
      .from(bbsMenuCacheTable)
      .where(eq(bbsMenuCacheTable.key, key))
      .limit(1);

    const row = rows[0];
    if (row == null) return null;

    return { key: row.key, data: row.data, lastUpdated: row.lastUpdated };
  },

  async put(record: BBSMenuCacheRecord): Promise<void> {
    const { db } = await getTauriDrizzleContext();
    await db
      .insert(bbsMenuCacheTable)
      .values({
        key: record.key,
        data: record.data,
        lastUpdated: record.lastUpdated,
      })
      .onConflictDoUpdate({
        target: bbsMenuCacheTable.key,
        set: { data: record.data, lastUpdated: record.lastUpdated },
      });
  },
};

export const tauriCacheRepository = {
  async get(url: string): Promise<CacheRecordInput | null> {
    const { db } = await getTauriDrizzleContext();
    const rows = await db.select().from(cacheTable).where(eq(cacheTable.url, url)).limit(1);

    const row = rows[0];
    if (row == null) {
      return null;
    }

    return {
      url: row.url,
      data: row.data,
      parsed: row.parsedJson == null ? null : JSON.parse(row.parsedJson),
      lastUpdated: row.lastUpdated,
      lastModified: row.lastModified,
      etag: row.etag,
      resLength: row.resLength,
      datSize: row.datSize,
      readcgiVer: row.readcgiVer,
      expired: row.expired == null ? null : row.expired !== 0,
      fetchedAfterExpired: row.fetchedAfterExpired == null ? null : row.fetchedAfterExpired !== 0,
      title: row.title,
      threadUrl: row.threadUrl,
      boardUrl: row.boardUrl,
      boardTitle: row.boardTitle,
      kind: row.kind,
    };
  },

  async put(record: CacheRecordInput): Promise<void> {
    const { db } = await getTauriDrizzleContext();

    await db
      .insert(cacheTable)
      .values({
        url: record.url,
        data: record.data,
        parsedJson: record.parsed == null ? null : JSON.stringify(record.parsed),
        lastUpdated: record.lastUpdated,
        lastModified: record.lastModified,
        etag: record.etag,
        resLength: record.resLength,
        datSize: record.datSize,
        readcgiVer: record.readcgiVer,
        expired: toNullableFlag(record.expired),
        fetchedAfterExpired: toNullableFlag(record.fetchedAfterExpired),
        title: record.title ?? null,
        threadUrl: record.threadUrl ?? null,
        boardUrl: record.boardUrl ?? null,
        boardTitle: record.boardTitle ?? null,
        kind: record.kind ?? null,
      })
      .onConflictDoUpdate({
        target: cacheTable.url,
        set: {
          data: record.data,
          parsedJson: record.parsed == null ? null : JSON.stringify(record.parsed),
          lastUpdated: record.lastUpdated,
          lastModified: record.lastModified,
          etag: record.etag,
          resLength: record.resLength,
          datSize: record.datSize,
          readcgiVer: record.readcgiVer,
          expired: toNullableFlag(record.expired),
          fetchedAfterExpired: toNullableFlag(record.fetchedAfterExpired),
          title: record.title ?? null,
          threadUrl: record.threadUrl ?? null,
          boardUrl: record.boardUrl ?? null,
          boardTitle: record.boardTitle ?? null,
          kind: record.kind ?? null,
        },
      });
  },

  async remove(url: string): Promise<void> {
    const { db } = await getTauriDrizzleContext();
    await db.delete(cacheTable).where(eq(cacheTable.url, url));
  },

  async clear(): Promise<void> {
    const { db } = await getTauriDrizzleContext();
    await db.delete(cacheTable);
  },

  async count(): Promise<number> {
    const { db } = await getTauriDrizzleContext();
    const rows = await db.select({ count: sql<number>`count(*)` }).from(cacheTable);
    return Number(rows[0]?.count ?? 0);
  },

  async clearOlderThan(dayUnix: number): Promise<void> {
    const { db } = await getTauriDrizzleContext();
    // 変更理由: 閲覧ログとdat落ち状態は本文がなくても復元に必要なので自動掃除から除外する。
    await db.delete(cacheTable).where(
      and(
        lt(cacheTable.lastUpdated, dayUnix),
        // 変更理由: 旧形式でkind未設定の本文キャッシュも、確認済みexpiredは保持する。
        or(isNull(cacheTable.expired), ne(cacheTable.expired, 1)),
        sql`(${cacheTable.kind} IS NULL OR ${cacheTable.kind} NOT IN ('thread', 'thread_state'))`,
      ),
    );
  },

  /**
   * スレログの削除判定に使うキーとスレURLだけを返す。
   * 本文を含む全件取得を避け、ログ削除を保存件数に比例して遅くしない。
   */
  async listLogIdentities(): Promise<Array<{ url: string; threadUrl: string | null }>> {
    const { db } = await getTauriDrizzleContext();
    return db
      .select({ url: cacheTable.url, threadUrl: cacheTable.threadUrl })
      .from(cacheTable)
      .where(eq(cacheTable.kind, "thread"));
  },

  async listLogs(offset: number, limit: number): Promise<CacheLogRecord[]> {
    const { db } = await getTauriDrizzleContext();
    const query = db
      .select({
        url: cacheTable.url,
        title: cacheTable.title,
        threadUrl: cacheTable.threadUrl,
        boardUrl: cacheTable.boardUrl,
        boardTitle: cacheTable.boardTitle,
        resLength: cacheTable.resLength,
        datSize: cacheTable.datSize,
        lastUpdated: cacheTable.lastUpdated,
      })
      .from(cacheTable)
      .where(eq(cacheTable.kind, "thread"))
      .orderBy(desc(cacheTable.lastUpdated));

    if (limit >= 0) {
      return query.limit(limit).offset(offset < 0 ? 0 : offset);
    }
    if (offset > 0) {
      // drizzle は limit 無しの offset を許さないため、十分大きい limit を指定する。
      return query.limit(-1).offset(offset);
    }
    return query;
  },

  async searchLogs(
    query: string,
    offset = 0,
    limit = -1,
    includeContent = false,
  ): Promise<CacheLogRecord[]> {
    const { db } = await getTauriDrizzleContext();
    // 本文(data)・parsed_json・タイトルを LIKE で横断検索する。
    // % と _ は LIKE のワイルドカードなのでエスケープする。
    const escaped = query.replace(/[\\%_]/g, (c) => `\\${c}`);
    const pattern = `%${escaped}%`;
    // 変更理由: レスプレビューを作るページ検索だけ本文も返し、通常のログ検索では本文の転送を避ける。
    const columns = {
      url: cacheTable.url,
      title: cacheTable.title,
      threadUrl: cacheTable.threadUrl,
      boardUrl: cacheTable.boardUrl,
      boardTitle: cacheTable.boardTitle,
      resLength: cacheTable.resLength,
      datSize: cacheTable.datSize,
      lastUpdated: cacheTable.lastUpdated,
      ...(includeContent ? { data: cacheTable.data, parsed: cacheTable.parsedJson } : {}),
    };
    const searchQuery = db
      .select(columns)
      .from(cacheTable)
      .where(
        and(
          eq(cacheTable.kind, "thread"),
          sql`(${cacheTable.title} LIKE ${pattern} ESCAPE '\\' OR ${cacheTable.data} LIKE ${pattern} ESCAPE '\\' OR ${cacheTable.parsedJson} LIKE ${pattern} ESCAPE '\\')`,
        ),
      )
      .orderBy(desc(cacheTable.lastUpdated));

    if (limit >= 0) {
      return searchQuery.limit(limit).offset(Math.max(offset, 0));
    }
    if (offset > 0) {
      return searchQuery.limit(-1).offset(offset);
    }
    return searchQuery;
  },

  async deleteLogs(): Promise<void> {
    const { db } = await getTauriDrizzleContext();
    await db.delete(cacheTable).where(eq(cacheTable.kind, "thread"));
  },
};

export const tauriHistoryRepository = {
  async add(url: string, title: string, date: number, boardTitle: string): Promise<void> {
    const { db } = await getTauriDrizzleContext();
    await db.insert(historyTable).values({ url, title, date, boardTitle });
  },

  async remove(url: string, date: number | null): Promise<void> {
    const { db } = await getTauriDrizzleContext();
    if (date != null) {
      await db
        .delete(historyTable)
        .where(and(eq(historyTable.url, url), eq(historyTable.date, date)));
      return;
    }

    await db.delete(historyTable).where(eq(historyTable.url, url));
  },

  /**
   * スレ単位の履歴削除で照合に使う ID と URL だけを返す。
   * 変更理由: 全履歴の列を読み込むと件数に比例して遅くなるため、照合に必要な列に絞る。
   */
  async listUrlIdentities(): Promise<Array<{ id: number; url: string }>> {
    const { db } = await getTauriDrizzleContext();
    return db.select({ id: historyTable.id, url: historyTable.url }).from(historyTable);
  },

  /** スレ単位の履歴削除で、一致した行をまとめて消す。 */
  async removeByIds(ids: readonly number[]): Promise<void> {
    if (ids.length === 0) return;
    const { db } = await getTauriDrizzleContext();
    await db.delete(historyTable).where(inArray(historyTable.id, [...ids]));
  },

  async get(offset: number, limit: number): Promise<HistoryRecord[]> {
    const { db } = await getTauriDrizzleContext();

    // 条件付きで offset/limit を積むため $dynamic() で動的ビルダーモードにする
    // (drizzle は既定で同一メソッドの再呼び出しを型レベルで禁止しており、再代入が型エラーになる)。
    let query = db.select().from(historyTable).orderBy(desc(historyTable.date)).$dynamic();

    if (offset >= 0) {
      query = query.offset(offset);
    }
    if (limit >= 0) {
      query = query.limit(limit);
    }

    return query;
  },

  async getUnique(offset: number, limit: number): Promise<HistoryRecord[]> {
    const chunkSize = limit >= 0 ? Math.max(limit * 2, 200) : 500;
    let currentOffset = offset >= 0 ? offset : 0;
    const unique: HistoryRecord[] = [];
    const inserted = new Set<string>();

    while (true) {
      const rows = await this.get(currentOffset, chunkSize);
      if (rows.length === 0) {
        return unique;
      }

      currentOffset += rows.length;
      for (const row of rows) {
        if (inserted.has(row.url)) {
          continue;
        }
        inserted.add(row.url);
        unique.push(row);

        if (limit >= 0 && unique.length >= limit) {
          return unique;
        }
      }

      if (rows.length < chunkSize) {
        return unique;
      }
    }
  },

  async getAll(): Promise<HistoryRecord[]> {
    const { db } = await getTauriDrizzleContext();
    return db.select().from(historyTable).orderBy(desc(historyTable.id));
  },

  async getByUrl(url: string): Promise<HistoryRecord[]> {
    const { db } = await getTauriDrizzleContext();
    return db
      .select()
      .from(historyTable)
      .where(eq(historyTable.url, url))
      .orderBy(desc(historyTable.date));
  },

  async count(): Promise<number> {
    const { db } = await getTauriDrizzleContext();
    const rows = await db.select({ count: sql<number>`count(*)` }).from(historyTable);
    return Number(rows[0]?.count ?? 0);
  },

  async clear(offset: number): Promise<void> {
    const { db, raw } = await getTauriDrizzleContext();
    if (offset < 0) {
      await db.delete(historyTable);
      return;
    }

    await raw.execute(
      "DELETE FROM history WHERE id IN (SELECT id FROM history ORDER BY id ASC LIMIT -1 OFFSET ?)",
      [offset],
    );
  },

  async clearRange(dayUnix: number): Promise<void> {
    const { db } = await getTauriDrizzleContext();
    await db.delete(historyTable).where(lt(historyTable.date, dayUnix));
  },
};

export const tauriReadStateRepository = {
  async set(readState: IReadState): Promise<{ boardUrl: string; normalizedUrl: string }> {
    const { db } = await getTauriDrizzleContext();

    const normalized = { ...readState };
    const url = urlFilter(normalized.url);
    normalized.url = url.replaced.href;
    const boardUrl = url.original.toBoard();
    const normalizedBoardUrl = urlFilter(boardUrl.href).replaced.href;

    await db
      .insert(readStateTable)
      .values({
        url: normalized.url,
        last: normalized.last,
        read: normalized.read,
        received: normalized.received,
        offset: normalized.offset ?? null,
        date: normalized.date ?? null,
        boardUrl: normalizedBoardUrl,
      })
      .onConflictDoUpdate({
        target: readStateTable.url,
        set: {
          last: normalized.last,
          read: normalized.read,
          received: normalized.received,
          offset: normalized.offset ?? null,
          date: normalized.date ?? null,
          boardUrl: normalizedBoardUrl,
        },
      });

    return {
      boardUrl: boardUrl.href,
      normalizedUrl: url.original.href,
    };
  },

  async get(url: string): Promise<IReadState | null> {
    const { db } = await getTauriDrizzleContext();
    const filtered = urlFilter(url);
    const rows = await db
      .select()
      .from(readStateTable)
      .where(eq(readStateTable.url, filtered.replaced.href))
      .limit(1);

    const row = rows[0];
    if (row == null) {
      return null;
    }

    return {
      url: filtered.original.href,
      last: row.last,
      read: row.read,
      received: row.received,
      offset: row.offset ?? undefined,
      date: row.date ?? undefined,
    };
  },

  async getAll(): Promise<IReadState[]> {
    const { db } = await getTauriDrizzleContext();
    const rows = await db.select().from(readStateTable);
    return rows.map((row) => ({
      url: row.url,
      last: row.last,
      read: row.read,
      received: row.received,
      offset: row.offset ?? undefined,
      date: row.date ?? undefined,
    }));
  },

  async getByBoard(url: string): Promise<IReadState[]> {
    const { db } = await getTauriDrizzleContext();
    const filtered = urlFilter(url);
    const rows = await db
      .select()
      .from(readStateTable)
      .where(eq(readStateTable.boardUrl, filtered.replaced.href));

    return rows.map((row) => ({
      url: row.url.replace(filtered.replaced.origin, filtered.original.origin),
      last: row.last,
      read: row.read,
      received: row.received,
      offset: row.offset ?? undefined,
      date: row.date ?? undefined,
    }));
  },

  async remove(url: string): Promise<string> {
    const { db } = await getTauriDrizzleContext();
    const filtered = urlFilter(url);
    await db.delete(readStateTable).where(eq(readStateTable.url, filtered.replaced.href));
    return filtered.original.href;
  },

  async clear(): Promise<void> {
    const { db } = await getTauriDrizzleContext();
    await db.delete(readStateTable);
  },
};

export const tauriWriteHistoryRepository = {
  async add(record: {
    url: string;
    res: number;
    title: string;
    name: string;
    mail: string;
    inputName: string;
    inputMail: string;
    message: string;
    date: number;
  }): Promise<void> {
    const { db } = await getTauriDrizzleContext();
    await db.insert(writeHistoryTable).values({
      url: record.url,
      res: record.res,
      title: record.title,
      name: record.name,
      mail: record.mail,
      inputName: record.inputName,
      inputMail: record.inputMail,
      message: record.message,
      date: record.date,
    });
  },

  async update(record: {
    id: number;
    url: string;
    res: number;
    title: string;
    name: string;
    mail: string;
    inputName: string;
    inputMail: string;
    message: string;
    date: number;
  }): Promise<void> {
    const { db } = await getTauriDrizzleContext();
    await db
      .update(writeHistoryTable)
      .set({
        url: record.url,
        res: record.res,
        title: record.title,
        name: record.name,
        mail: record.mail,
        inputName: record.inputName,
        inputMail: record.inputMail,
        message: record.message,
        date: record.date,
      })
      .where(eq(writeHistoryTable.id, record.id));
  },

  async remove(url: string, res: number): Promise<void> {
    const { db } = await getTauriDrizzleContext();
    await db
      .delete(writeHistoryTable)
      .where(and(eq(writeHistoryTable.url, url), eq(writeHistoryTable.res, res)));
  },

  async get(offset: number, limit: number): Promise<WriteHistoryRecord[]> {
    const { db } = await getTauriDrizzleContext();
    let query = db
      .select({
        id: writeHistoryTable.id,
        url: writeHistoryTable.url,
        res: writeHistoryTable.res,
        title: writeHistoryTable.title,
        name: writeHistoryTable.name,
        mail: writeHistoryTable.mail,
        input_name: writeHistoryTable.inputName,
        input_mail: writeHistoryTable.inputMail,
        message: writeHistoryTable.message,
        date: writeHistoryTable.date,
      })
      .from(writeHistoryTable)
      .orderBy(desc(writeHistoryTable.date))
      // 条件付きで offset/limit を積むため $dynamic() で動的ビルダーモードにする。
      .$dynamic();

    if (offset >= 0) {
      query = query.offset(offset);
    }
    if (limit >= 0) {
      query = query.limit(limit);
    }

    return query;
  },

  async getByUrl(url: string): Promise<WriteHistoryRecord[]> {
    const { db } = await getTauriDrizzleContext();
    return db
      .select({
        id: writeHistoryTable.id,
        url: writeHistoryTable.url,
        res: writeHistoryTable.res,
        title: writeHistoryTable.title,
        name: writeHistoryTable.name,
        mail: writeHistoryTable.mail,
        input_name: writeHistoryTable.inputName,
        input_mail: writeHistoryTable.inputMail,
        message: writeHistoryTable.message,
        date: writeHistoryTable.date,
      })
      .from(writeHistoryTable)
      .where(eq(writeHistoryTable.url, url))
      .orderBy(asc(writeHistoryTable.id));
  },

  async getAll(): Promise<WriteHistoryRecord[]> {
    const { db } = await getTauriDrizzleContext();
    return db
      .select({
        id: writeHistoryTable.id,
        url: writeHistoryTable.url,
        res: writeHistoryTable.res,
        title: writeHistoryTable.title,
        name: writeHistoryTable.name,
        mail: writeHistoryTable.mail,
        input_name: writeHistoryTable.inputName,
        input_mail: writeHistoryTable.inputMail,
        message: writeHistoryTable.message,
        date: writeHistoryTable.date,
      })
      .from(writeHistoryTable)
      .orderBy(desc(writeHistoryTable.id));
  },

  async count(): Promise<number> {
    const { db } = await getTauriDrizzleContext();
    const rows = await db.select({ count: sql<number>`count(*)` }).from(writeHistoryTable);
    return Number(rows[0]?.count ?? 0);
  },

  async clear(offset: number): Promise<void> {
    const { db, raw } = await getTauriDrizzleContext();
    if (offset < 0) {
      await db.delete(writeHistoryTable);
      return;
    }

    await raw.execute(
      "DELETE FROM write_history WHERE id IN (SELECT id FROM write_history ORDER BY id ASC LIMIT -1 OFFSET ?)",
      [offset],
    );
  },

  async clearRange(dayUnix: number): Promise<void> {
    const { db } = await getTauriDrizzleContext();
    await db.delete(writeHistoryTable).where(lt(writeHistoryTable.date, dayUnix));
  },
};

/**
 * 閲覧専用ビルドが同梱ログから板一覧とスレ一覧を読む。
 * viewer_boards は閲覧専用のDBにだけあるテーブルなので、通常ビルドからは呼ばない。
 */
export const tauriViewerRepository = {
  /**
   * 正規化済みの語のどれかを本文に含むログのキー（cache.url）を返す。
   * 本文検索用のテーブルを持たないDB（通常ビルド）では null を返し、呼び出し側が全件を調べる。
   */
  async findLogUrlsByNormalizedText(needles: readonly string[]): Promise<string[] | null> {
    const { raw } = await getTauriDrizzleContext();
    const tables = await raw.select<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'viewer_log_text'",
    );
    if (tables.length === 0) return null;
    if (needles.length === 0) return [];

    // LIKE のワイルドカード（% _）と区切りの \ は、語そのものとして扱うためエスケープする。
    const patterns = needles.map(
      (needle) => `%${needle.replace(/[\\%_]/g, (char) => `\\${char}`)}%`,
    );
    const condition = patterns.map(() => "body LIKE ? ESCAPE '\\'").join(" OR ");
    const rows = await raw.select<{ url: string }>(
      `SELECT url FROM viewer_log_text WHERE ${condition}`,
      patterns,
    );
    return rows.map((row) => row.url);
  },

  async listBoards(): Promise<Array<{ boardUrl: string; title: string; category: string }>> {
    const { raw } = await getTauriDrizzleContext();
    const rows = await raw.select<ViewerBoardRow>(
      "SELECT board_url, title, category FROM viewer_boards ORDER BY category, title",
    );
    return rows.map((row) => ({
      boardUrl: row.board_url,
      title: row.title,
      category: row.category,
    }));
  },

  async listBoardThreads(
    boardUrl: string,
  ): Promise<Array<{ url: string; title: string; resLength: number; lastUpdated: number }>> {
    const { raw } = await getTauriDrizzleContext();
    // 本文を含む列は読まず、一覧に必要な列だけを取る。
    const rows = await raw.select<{
      url: string;
      title: string | null;
      res_length: number | null;
      last_updated: number;
    }>(
      "SELECT url, title, res_length, last_updated FROM cache WHERE kind = 'thread' AND board_url = ? ORDER BY last_updated DESC",
      [boardUrl],
    );
    return rows.map((row) => ({
      url: row.url,
      title: row.title ?? row.url,
      resLength: row.res_length ?? 0,
      lastUpdated: row.last_updated,
    }));
  },
};
