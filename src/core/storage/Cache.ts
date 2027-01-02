import { getThreadRecordKey, getThreadUrlAliases } from "packages/chlib/src/index";
import { createLogger } from "src/app/logger";
import { platform } from "src/app/platform";
import type { ObjectStore } from "src/app/platform/types";
import { isHttps } from "src/core/network/url-protocol";
import { getTauriRepositories, isTauriRuntime } from "src/core/storage/TauriDrizzleBridge";
import { stripHtml } from "src/core/util/strip-html";

const logger = createLogger("core/storage");

interface ThreadLogIdentity {
  /** キャッシュキー（dat パスなど）。削除対象のキー。 */
  url: string;
  /** スレを再表示するためのURL。旧データでは dat キーで代替する。 */
  threadUrl: string | null;
}

/** 保存済みスレURLが、削除対象のスレと同じ表記・同じスレIDかを判定する。 */
function isSameThreadLog(
  targetAliases: ReadonlySet<string>,
  targetRecordKey: string | null,
  candidateUrl: string,
): boolean {
  if (targetAliases.has(candidateUrl)) return true;
  return targetRecordKey != null && getThreadRecordKey(candidateUrl) === targetRecordKey;
}

/**
 * キャッシュデータを管理するクラス
 * IndexedDBを使用して、通信結果をローカルに保存します
 */
/**
 * ログ一覧用のメタ情報付きキャッシュレコード。
 * kind==="thread" のスレッドキャッシュ（＝閲覧ログ）のみを対象とする。
 */
export interface LogRecord {
  /** キャッシュキー（dat パス）。識別子として使う。 */
  url: string;
  /** スレを再表示するための read.cgi 形式 URL。 */
  threadUrl: string;
  title: string;
  boardUrl: string;
  boardTitle: string;
  resLength: number | null;
  datSize: number | null;
  lastUpdated: number;
  isHttps: boolean;
}

export interface LogSearchPreview {
  responseNumber: number;
  text: string;
}

export interface LogSearchResult extends LogRecord {
  preview: LogSearchPreview | null;
}

/**
 * バックアップ用の過去ログ本体。
 * 一覧用の LogRecord だけでは本文を復元できないため、キャッシュの全フィールドを保持する。
 */
export interface LogArchiveRecord {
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
  fetchedAfterExpired: boolean | null;
  title: string | null;
  threadUrl: string | null;
  boardUrl: string | null;
  boardTitle: string | null;
  kind: "thread";
}

/**
 * ファイルから取り込んだログ。
 * 変更理由: Sikiログやdatは通信で再取得できないため、本文ごとログとして保存し、
 * ログ一覧から開き直せるようにする。本文の型は view 側（IRes）に依存させない。
 */
export interface ImportedLogInput {
  /** 保存キー。実スレのdatパスと衝突しないよう、取り込み用のURLを渡す。 */
  key: string;
  threadUrl: string;
  title: string;
  boardUrl: string;
  /** 板の表示名。分からなければ省略する。 */
  boardTitle?: string;
  responses: readonly object[];
  /**
   * ログ一覧の並び順に使う更新時刻（ミリ秒）。省略時は保存した時刻。
   * 元のアプリが本文を取得した時刻を渡すと、大量に取り込んでも一覧が取得日時順になる。
   */
  lastUpdated?: number;
}

export interface ImportedLogContent {
  title: string;
  responses: unknown[];
}

export interface LogSearchPage {
  logs: LogSearchResult[];
  nextOffset: number;
  hasMore: boolean;
}

export interface LogResponsesPage {
  logs: Array<{ threadUrl: string; responses: Array<{ number: number; text: string }> | null }>;
  nextOffset: number;
  hasMore: boolean;
}

interface SearchableLogResponse {
  number: number;
  message: string;
}

const PREVIEW_CONTEXT_BEFORE = 64;
const PREVIEW_CONTEXT_AFTER = 112;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function parseStoredThread(parsed: unknown): unknown {
  if (typeof parsed !== "string") return parsed;

  try {
    return JSON.parse(parsed) as unknown;
  } catch (error) {
    logger.error("ログ検索プレビューの保存済み本文を解析できません", error);
    return null;
  }
}

function getRawDataMessageIndex(threadUrl: string): number {
  try {
    const hostname = new URL(threadUrl).hostname.toLowerCase();
    return hostname === "machi.to" ||
      hostname.endsWith(".machi.to") ||
      hostname.endsWith(".shitaraba.net")
      ? 4
      : 3;
  } catch {
    return 3;
  }
}

function getSearchableLogResponses(
  data: string | null,
  parsed: unknown,
  threadUrl: string,
): SearchableLogResponse[] {
  const thread = parseStoredThread(parsed);
  if (isRecord(thread)) {
    // 変更理由: read.cgi形式はdataではなくparsedに本文を持つため、保存形式ごとのレス配列を読む。
    const responseList = Array.isArray(thread.res)
      ? thread.res
      : Array.isArray(thread.posts)
        ? thread.posts
        : Array.isArray(thread.responses)
          ? thread.responses
          : [];
    const responses = responseList.flatMap((value, index) => {
      if (!isRecord(value) || typeof value.message !== "string") return [];
      const responseNumber =
        typeof value.number === "number"
          ? value.number
          : typeof value.num === "number"
            ? value.num
            : index + 1;
      return [{ number: responseNumber, message: value.message }];
    });
    if (responses.length > 0) return responses;
  }

  if (!data) return [];
  const messageIndex = getRawDataMessageIndex(threadUrl);
  const responses = data.split(/\r?\n/u).flatMap((line, index) => {
    const fields = line.split("<>");
    if (fields.length <= messageIndex) return [];
    const numberFromData = /^\d+$/u.test(fields[0]) ? Number(fields[0]) : index + 1;
    return [{ number: numberFromData, message: fields[messageIndex] }];
  });
  return responses.length > 0 ? responses : [{ number: 1, message: data }];
}

function createLogSearchPreview(
  data: string | null,
  parsed: unknown,
  threadUrl: string,
  query: string,
): LogSearchPreview | null {
  const needle = query.trim().toLowerCase();
  if (!needle) return null;

  for (const response of getSearchableLogResponses(data, parsed, threadUrl)) {
    const text = stripHtml(response.message).replace(/\r\n?/gu, "\n");
    const matchStart = text.toLowerCase().indexOf(needle);
    if (matchStart < 0) continue;

    const start = Math.max(0, matchStart - PREVIEW_CONTEXT_BEFORE);
    const end = Math.min(text.length, matchStart + needle.length + PREVIEW_CONTEXT_AFTER);
    return {
      responseNumber: response.number,
      text: `${start > 0 ? "…" : ""}${text.slice(start, end)}${end < text.length ? "…" : ""}`,
    };
  }

  return null;
}

export default class Cache {
  key: string;
  data: string | null = null;
  parsed: unknown = null;
  lastUpdated: number | null = null;
  lastModified: number | null = null;
  etag: string | null = null;
  resLength: number | null = null;
  datSize: number | null = null;
  readcgiVer: number | null = null;
  // 変更理由: 確定したdat落ちを保存し、再表示時にsubject.txtへ再照会しない。
  expired: boolean | null = null;
  // 変更理由: expiredは本文の取得に失敗した回にも付くため、それだけでは途中までのログと区別できない。
  // dat落ちの確認後に本文を取得できたログだけに付け、再表示時の通信を省く根拠にする。
  fetchedAfterExpired: boolean | null = null;
  // 変更理由: 閲覧ログ機能のため、スレのメタ情報をキャッシュに同居させる。
  // kind でスレ(thread)を板/bbsmenu/短縮URL等の他キャッシュと区別し、ログ一覧の対象を絞る。
  title: string | null = null;
  threadUrl: string | null = null;
  boardUrl: string | null = null;
  boardTitle: string | null = null;
  kind: string | null = null;

  constructor(key: string) {
    this.key = key;
  }

  /**
   * ストアを取得します
   */
  private static _getStore(): ObjectStore {
    return platform.storage.getStore("Cache");
  }

  /**
   * キャッシュの件数を取得します
   */
  static async count(): Promise<number> {
    // 変更理由: Tauri版はIndexedDBではなくSQLite(Drizzle)を正とする。
    if (isTauriRuntime()) {
      const { tauriCacheRepository } = await getTauriRepositories();
      return tauriCacheRepository.count();
    }

    return this._getStore().count();
  }

  /**
   * 全キャッシュを削除します
   */
  static async delete(): Promise<void> {
    // 変更理由: Tauri版はIndexedDBではなくSQLite(Drizzle)を正とする。
    if (isTauriRuntime()) {
      const { tauriCacheRepository } = await getTauriRepositories();
      await tauriCacheRepository.clear();
      return;
    }

    await this._getStore().clear();
  }

  /**
   * 指定日数以上古いキャッシュを削除します。
   * 変更理由: 閲覧ログとdat落ち状態は本文がなくても復元に必要なので、自動掃除では消さない。
   */
  static async clearRange(day: number): Promise<void> {
    const dayUnix = Date.now() - day * 24 * 60 * 60 * 1000;

    // 変更理由: Tauri版はIndexedDBではなくSQLite(Drizzle)を正とする。
    if (isTauriRuntime()) {
      const { tauriCacheRepository } = await getTauriRepositories();
      await tauriCacheRepository.clearOlderThan(dayUnix);
      return;
    }

    const store = this._getStore();
    const rows = (await store
      .index("last_updated")
      .getAll(IDBKeyRange.upperBound(dayUnix, true))) as Array<{
      url: string;
      kind?: string | null;
      expired?: boolean | null;
    }>;
    await Promise.all(
      rows
        // 変更理由: 旧形式の本文キャッシュはkind未設定でもexpiredだけは保持する。
        .filter(
          (row) => row.kind !== "thread" && row.kind !== "thread_state" && row.expired !== true,
        )
        .map((row) => store.delete(row.url)),
    );
  }

  /**
   * 閲覧ログ(kind==="thread")の一覧を最終取得日時の降順で返します。
   */
  static async listLogs(offset = 0, limit = -1): Promise<LogRecord[]> {
    // 変更理由: Tauri版はIndexedDBではなくSQLite(Drizzle)を正とする。
    if (isTauriRuntime()) {
      const { tauriCacheRepository } = await getTauriRepositories();
      const rows = await tauriCacheRepository.listLogs(offset, limit);
      return rows.map((row) => Cache._toLogRecord(row));
    }

    const store = this._getStore();
    // 変更理由: ログ本文を含む全レコードを一括展開すると、大量ログ環境で
    // 一覧を開くだけでもUIが長時間停止するため、降順カーソルで必要件数だけ読む。
    const { values } = await store.index("last_updated").getPage({
      direction: "prev",
      offset: Math.max(offset, 0),
      limit: limit < 0 ? Number.MAX_SAFE_INTEGER : limit,
      filter: { key: "kind", value: "thread" },
    });
    return (values as Array<Record<string, unknown>>).map((row) =>
      Cache._toLogRecord({
        url: row.url as string,
        title: (row.title as string) ?? null,
        threadUrl: (row.thread_url as string) ?? null,
        boardUrl: (row.board_url as string) ?? null,
        boardTitle: (row.board_title as string) ?? null,
        resLength: (row.res_length as number) ?? null,
        datSize: (row.dat_size as number) ?? null,
        lastUpdated: (row.last_updated as number) ?? 0,
      }),
    );
  }

  /** 検索条件をスレ単位で評価できるよう、本文だけを小分けに読み出す。 */
  static async scanLogResponsesPage(offset: number, limit: number): Promise<LogResponsesPage> {
    const records = await Cache.listLogs(offset, limit);
    const logs = await Cache.scanLogResponses(records);
    return { logs, nextOffset: offset + records.length, hasMore: records.length === limit };
  }

  /**
   * 指定したログだけの本文を読み出す。
   * 変更理由: 本文に語を含むログを先に絞れる場合、残りの本文を読まずに済ませるため。
   */
  static async scanLogResponsesOf(
    records: ReadonlyArray<{ url: string; threadUrl: string }>,
  ): Promise<LogResponsesPage["logs"]> {
    return Cache.scanLogResponses(records);
  }

  private static scanLogResponses(
    records: ReadonlyArray<{ url: string; threadUrl: string }>,
  ): Promise<LogResponsesPage["logs"]> {
    return Promise.all(
      records.map(async (record) => {
        const cache = new Cache(record.url);
        await cache.get();
        return {
          threadUrl: record.threadUrl,
          // 本文が保存されていないログを空の本文と区別し、否定条件の誤判定を防ぐ。
          responses:
            cache.data === null && cache.parsed === null
              ? null
              : getSearchableLogResponses(cache.data, cache.parsed, record.threadUrl).map(
                  (response) => ({
                    number: response.number,
                    text: stripHtml(response.message).replace(/\r\n?/gu, "\n"),
                  }),
                ),
        };
      }),
    );
  }

  /**
   * 検索用に正規化済みの語のどれかを本文に含むログのキー（`LogRecord.url`）を返す。
   * 本文検索用のテーブルを持たない保存先（通常のデータベース）では null を返し、
   * 呼び出し側は全ログを調べる。語を含まないログは、読まなくても一致しないと分かる。
   */
  static async findLogUrlsByNormalizedText(needles: readonly string[]): Promise<string[] | null> {
    if (!isTauriRuntime()) return null;
    const { tauriViewerRepository } = await getTauriRepositories();
    return tauriViewerRepository.findLogUrlsByNormalizedText(needles);
  }

  /**
   * 過去ログを本文付きで取得します。
   * 一覧画面はメタ情報だけで十分だが、バックアップでは dat/parsed も必要になる。
   */
  static async getLogArchiveRecords(): Promise<LogArchiveRecord[]> {
    const rows = await Cache.listLogs();
    const records: LogArchiveRecord[] = [];

    for (const row of rows) {
      const cache = new Cache(row.url);
      try {
        await cache.get();
      } catch {
        // 一覧に残った古い壊れたキャッシュは、他のログのバックアップを妨げない。
        continue;
      }

      if (
        cache.lastUpdated == null ||
        (cache.data == null && (cache.parsed == null || typeof cache.parsed !== "object"))
      ) {
        continue;
      }

      records.push({
        url: cache.key,
        data: cache.data,
        parsed: cache.parsed,
        lastUpdated: cache.lastUpdated,
        lastModified: cache.lastModified,
        etag: cache.etag,
        resLength: cache.resLength,
        datSize: cache.datSize,
        readcgiVer: cache.readcgiVer,
        expired: cache.expired,
        fetchedAfterExpired: cache.fetchedAfterExpired,
        title: cache.title,
        threadUrl: cache.threadUrl,
        boardUrl: cache.boardUrl,
        boardTitle: cache.boardTitle,
        kind: "thread",
      });
    }

    return records;
  }

  /**
   * 過去ログをアーカイブの内容へ置き換えます。
   * ログは「バックアップ時点の状態」を復元するデータなので、既存ログとの混在を避ける。
   */
  static async replaceLogArchiveRecords(records: LogArchiveRecord[]): Promise<void> {
    await Cache.deleteLogs();

    for (const record of records) {
      const cache = new Cache(record.url);
      cache.data = record.data;
      cache.parsed = record.parsed;
      cache.lastUpdated = record.lastUpdated;
      cache.lastModified = record.lastModified;
      cache.etag = record.etag;
      cache.resLength = record.resLength;
      cache.datSize = record.datSize;
      cache.readcgiVer = record.readcgiVer;
      cache.expired = record.expired;
      cache.fetchedAfterExpired = record.fetchedAfterExpired;
      cache.title = record.title;
      cache.threadUrl = record.threadUrl;
      cache.boardUrl = record.boardUrl;
      cache.boardTitle = record.boardTitle;
      cache.kind = "thread";
      await cache.put();
    }
  }

  /**
   * 取り込んだログを閲覧ログ(kind==="thread")として保存します。
   * 同じキーなら上書きするため、同じファイルを取り込み直しても一覧に重複しない。
   */
  static async saveImportedLog(log: ImportedLogInput): Promise<void> {
    const cache = new Cache(log.key);
    // 本文は dat 文字列ではなく parsed へ置く。検索・バックアップは parsed.res を読む。
    cache.parsed = { title: log.title, res: log.responses };
    cache.resLength = log.responses.length;
    cache.lastUpdated = log.lastUpdated ?? Date.now();
    cache.title = log.title;
    cache.threadUrl = log.threadUrl;
    cache.boardUrl = log.boardUrl;
    cache.boardTitle = log.boardTitle ?? null;
    cache.kind = "thread";
    await cache.put();
  }

  /** 取り込み済みログの本文を読む。保存されていなければ null を返す。 */
  static async getImportedLog(key: string): Promise<ImportedLogContent | null> {
    const cache = new Cache(key);
    try {
      await cache.get();
    } catch (error) {
      // 未保存は通常の結果として扱い、保存先の障害だけを呼び出し側へ伝える。
      if (error instanceof Error && error.message === "キャッシュが存在しません") return null;
      throw error;
    }

    if (!isRecord(cache.parsed) || !Array.isArray(cache.parsed.res)) return null;
    return {
      title: typeof cache.parsed.title === "string" ? cache.parsed.title : (cache.title ?? ""),
      responses: cache.parsed.res,
    };
  }

  /**
   * 閲覧ログ(kind==="thread")のみを削除します（板/bbsmenu等の他キャッシュは残す）。
   */
  static async deleteLogs(): Promise<void> {
    // 変更理由: Tauri版はIndexedDBではなくSQLite(Drizzle)を正とする。
    if (isTauriRuntime()) {
      const { tauriCacheRepository } = await getTauriRepositories();
      await tauriCacheRepository.deleteLogs();
      return;
    }

    const store = this._getStore();
    const all = (await store.getAll()) as Array<{
      url: string;
      kind?: string | null;
    }>;
    await Promise.all(
      all.filter((row) => row.kind === "thread").map((row) => store.delete(row.url)),
    );
  }

  /** 指定スレッドの閲覧ログだけを削除し、スレッド本文以外のキャッシュは残す。 */
  static async deleteLog(threadUrl: string): Promise<number> {
    const aliases = new Set(getThreadUrlAliases(threadUrl));
    const recordKey = getThreadRecordKey(threadUrl);

    // 変更理由: Tauri版はIndexedDBではなくSQLite(Drizzle)を正とする。
    if (isTauriRuntime()) {
      const { tauriCacheRepository } = await getTauriRepositories();
      // 変更理由: 本文を含む全ログを読み込むと保存件数に比例して削除が遅くなるため、
      // 照合に必要なURLだけを取得し、一致したキーを直接消す。
      const identities = (await tauriCacheRepository.listLogIdentities()) as ThreadLogIdentity[];
      const targetKeys = identities
        .filter((identity) =>
          isSameThreadLog(aliases, recordKey, identity.threadUrl ?? identity.url),
        )
        .map((identity) => identity.url);
      await Promise.all(targetKeys.map((key) => tauriCacheRepository.remove(key)));
      return targetKeys.length;
    }

    const store = this._getStore();
    const targetKeys = new Set<string>();
    // 索引には本文が含まれないため、全レコードを展開せず対象のキャッシュキーだけを得られる。
    for (const alias of aliases) {
      const keys = await store.index("thread_url").getAllKeys(alias);
      for (const key of keys) targetKeys.add(String(key));
    }

    if (targetKeys.size === 0 && recordKey != null) {
      // 変更理由: thread_url索引の導入前や5chのサーバー移転前など、URL表記が
      // 一致しない旧ログは、スレIDの同一性キーで照合して取りこぼさない。
      const logs = await Cache.listLogs();
      for (const log of logs) {
        if (getThreadRecordKey(log.threadUrl) === recordKey) {
          targetKeys.add(log.url);
        }
      }
    }

    await Promise.all([...targetKeys].map((key) => new Cache(key).delete()));
    return targetKeys.size;
  }

  /**
   * 閲覧ログ(kind==="thread")の本文を全文検索し、最終取得日時の降順で返します。
   * ブラウザは保存済み dat/parsed を線形スキャン、Tauri は SQL の LIKE で検索する。
   */
  static async searchLogs(query: string): Promise<LogRecord[]> {
    const needle = query.trim().toLowerCase();
    if (needle === "") {
      return Cache.listLogs();
    }

    // 変更理由: Tauri版はIndexedDBではなくSQLite(Drizzle)を正とする。
    if (isTauriRuntime()) {
      const { tauriCacheRepository } = await getTauriRepositories();
      const rows = await tauriCacheRepository.searchLogs(query.trim());
      return rows.map((row) => Cache._toLogRecord(row));
    }

    const store = this._getStore();
    const all = (await store.getAll()) as Array<Record<string, unknown>>;
    const matched = all
      .filter((row) => row.kind === "thread")
      .filter((row) => {
        const data = typeof row.data === "string" ? row.data : "";
        // read.cgi(HTML)スレは data が無く parsed に本文を持つため、両方を対象にする。
        const parsed = row.parsed != null ? JSON.stringify(row.parsed) : "";
        const title = typeof row.title === "string" ? row.title : "";
        return `${title}\n${data}\n${parsed}`.toLowerCase().includes(needle);
      })
      .sort((a, b) => ((b.last_updated as number) ?? 0) - ((a.last_updated as number) ?? 0))
      .map((row) =>
        Cache._toLogRecord({
          url: row.url as string,
          title: (row.title as string) ?? null,
          threadUrl: (row.thread_url as string) ?? null,
          boardUrl: (row.board_url as string) ?? null,
          boardTitle: (row.board_title as string) ?? null,
          resLength: (row.res_length as number) ?? null,
          datSize: (row.dat_size as number) ?? null,
          lastUpdated: (row.last_updated as number) ?? 0,
        }),
      );
    return matched;
  }

  /**
   * 本文検索を一定件数ずつ進めます。
   * ブラウザでは scanLimit 件だけ本文を展開し、Tauri ではSQL検索結果をページングします。
   */
  static async searchLogsPage(
    query: string,
    offset: number,
    scanLimit: number,
  ): Promise<LogSearchPage> {
    const needle = query.trim().toLowerCase();
    if (needle === "") {
      const logs = await Cache.listLogs(offset, scanLimit);
      return {
        logs: logs.map((log) => ({ ...log, preview: null })),
        nextOffset: offset + logs.length,
        hasMore: logs.length === scanLimit,
      };
    }

    if (isTauriRuntime()) {
      const { tauriCacheRepository } = await getTauriRepositories();
      const rows = await tauriCacheRepository.searchLogs(query.trim(), offset, scanLimit + 1, true);
      const hasMore = rows.length > scanLimit;
      const pageRows = hasMore ? rows.slice(0, scanLimit) : rows;
      return {
        logs: pageRows.map((row) => ({
          ...Cache._toLogRecord(row),
          preview: createLogSearchPreview(
            row.data ?? null,
            row.parsed ?? null,
            row.threadUrl ?? row.url,
            needle,
          ),
        })),
        nextOffset: offset + pageRows.length,
        hasMore,
      };
    }

    const { values, hasMore } = await Cache._getStore()
      .index("last_updated")
      .getPage({
        direction: "prev",
        offset: Math.max(offset, 0),
        limit: scanLimit,
        filter: { key: "kind", value: "thread" },
      });
    const rows = values as Array<Record<string, unknown>>;
    const logs = rows
      .filter((row) => {
        const data = typeof row.data === "string" ? row.data : "";
        const parsed = row.parsed != null ? JSON.stringify(row.parsed) : "";
        const title = typeof row.title === "string" ? row.title : "";
        return `${title}\n${data}\n${parsed}`.toLowerCase().includes(needle);
      })
      .map((row) => ({
        ...Cache._toLogRecord({
          url: row.url as string,
          title: (row.title as string) ?? null,
          threadUrl: (row.thread_url as string) ?? null,
          boardUrl: (row.board_url as string) ?? null,
          boardTitle: (row.board_title as string) ?? null,
          resLength: (row.res_length as number) ?? null,
          datSize: (row.dat_size as number) ?? null,
          lastUpdated: (row.last_updated as number) ?? 0,
        }),
        preview: createLogSearchPreview(
          typeof row.data === "string" ? row.data : null,
          row.parsed,
          typeof row.thread_url === "string" ? row.thread_url : String(row.url),
          needle,
        ),
      }));
    return {
      logs,
      nextOffset: Math.max(offset, 0) + rows.length,
      hasMore,
    };
  }

  private static _toLogRecord(row: {
    url: string;
    title: string | null;
    threadUrl: string | null;
    boardUrl: string | null;
    boardTitle: string | null;
    resLength: number | null;
    datSize: number | null;
    lastUpdated: number;
  }): LogRecord {
    // 旧データ救済: thread_url 未保存の古いログは dat キー url で代替する。
    const threadUrl = row.threadUrl ?? row.url;
    return {
      url: row.url,
      threadUrl,
      title: row.title ?? "",
      boardUrl: row.boardUrl ?? "",
      boardTitle: row.boardTitle ?? "",
      resLength: row.resLength,
      datSize: row.datSize,
      lastUpdated: row.lastUpdated,
      isHttps: isHttps(threadUrl),
    };
  }

  /**
   * キャッシュを取得します
   */
  async get(): Promise<void> {
    try {
      if (isTauriRuntime()) {
        // 変更理由: Tauri版はIndexedDBではなくSQLite(Drizzle)を正とする。
        const { tauriCacheRepository } = await getTauriRepositories();
        const result = await tauriCacheRepository.get(this.key);
        if (result == null) {
          throw new Error("キャッシュが存在しません");
        }

        this.data = result.data;
        this.parsed = result.parsed;
        this.lastUpdated = result.lastUpdated;
        this.lastModified = result.lastModified;
        this.etag = result.etag;
        this.resLength = result.resLength;
        this.datSize = result.datSize;
        this.readcgiVer = result.readcgiVer;
        this.expired = result.expired;
        this.fetchedAfterExpired = result.fetchedAfterExpired ?? null;
        this.title = result.title ?? null;
        this.threadUrl = result.threadUrl ?? null;
        this.boardUrl = result.boardUrl ?? null;
        this.boardTitle = result.boardTitle ?? null;
        this.kind = result.kind ?? null;
        return;
      }

      const result = await Cache._getStore().get(this.key);
      if (result == null) {
        throw new Error("キャッシュが存在しません");
      }

      // 結果をこのインスタンスのプロパティにマップ
      const data = result as Record<string, unknown>;
      for (const key in data) {
        const val = data[key];
        const newKey = this._mapKey(key);
        (this as Record<string, unknown>)[newKey] = val ?? null;
      }
    } catch (e) {
      const error = e as Error;
      if (error.message !== "キャッシュが存在しません") {
        logger.error("Cache::get: トランザクション中断", error);
      }
      throw e;
    }
  }

  /**
   * キャッシュを保存します
   */
  async put(data?: string, options?: { lastModified?: number; etag?: string }): Promise<void> {
    // 引数が渡された場合はプロパティを更新
    if (data !== undefined) {
      this.data = data;
      this.lastUpdated = Date.now();
    }
    if (options?.lastModified !== undefined) {
      this.lastModified = options.lastModified;
    }
    if (options?.etag !== undefined) {
      this.etag = options.etag;
    }

    // データの妥当性を検証
    if (!this._validateData()) {
      throw new Error("キャッシュしようとしたデータが不正です");
    }

    // NULLを空白に置換
    const dataToStore = this.data != null ? this.data.replaceAll("\u0000", "\u0020") : null;

    try {
      if (isTauriRuntime()) {
        // 変更理由: Tauri版はIndexedDBではなくSQLite(Drizzle)を正とする。
        const { tauriCacheRepository } = await getTauriRepositories();
        await tauriCacheRepository.put({
          url: this.key,
          data: dataToStore,
          parsed: this.parsed || null,
          lastUpdated: this.lastUpdated!,
          lastModified: this.lastModified || null,
          etag: this.etag || null,
          resLength: this.resLength || null,
          datSize: this.datSize || null,
          readcgiVer: this.readcgiVer || null,
          expired: this.expired,
          fetchedAfterExpired: this.fetchedAfterExpired,
          title: this.title || null,
          threadUrl: this.threadUrl || null,
          boardUrl: this.boardUrl || null,
          boardTitle: this.boardTitle || null,
          kind: this.kind || null,
        });
        return;
      }

      await Cache._getStore().put({
        url: this.key,
        data: dataToStore,
        parsed: this.parsed || null,
        last_updated: this.lastUpdated,
        last_modified: this.lastModified || null,
        etag: this.etag || null,
        res_length: this.resLength || null,
        dat_size: this.datSize || null,
        readcgi_ver: this.readcgiVer || null,
        expired: this.expired,
        fetched_after_expired: this.fetchedAfterExpired,
        title: this.title || null,
        thread_url: this.threadUrl || null,
        board_url: this.boardUrl || null,
        board_title: this.boardTitle || null,
        kind: this.kind || null,
      });
    } catch (e) {
      logger.error("Cache::put: トランザクション中断", e);
      throw e;
    }
  }

  /**
   * キャッシュを削除します
   */
  async delete(): Promise<void> {
    try {
      if (isTauriRuntime()) {
        // 変更理由: Tauri版はIndexedDBではなくSQLite(Drizzle)を正とする。
        const { tauriCacheRepository } = await getTauriRepositories();
        await tauriCacheRepository.remove(this.key);
        return;
      }

      await Cache._getStore().delete(this.key);
    } catch (e) {
      logger.error("Cache::delete: トランザクション中断");
      throw e;
    }
  }

  /**
   * データベース上のキー名を、インスタンスプロパティ名にマップします
   */
  private _mapKey(key: string): string {
    const keyMap: Record<string, string> = {
      last_updated: "lastUpdated",
      last_modified: "lastModified",
      res_length: "resLength",
      dat_size: "datSize",
      readcgi_ver: "readcgiVer",
      fetched_after_expired: "fetchedAfterExpired",
      thread_url: "threadUrl",
      board_url: "boardUrl",
      board_title: "boardTitle",
    };
    return keyMap[key] ?? key;
  }

  /**
   * キャッシュデータの妥当性を検証します
   */
  private _validateData(): boolean {
    // keyは必須
    if (typeof this.key !== "string") {
      return false;
    }

    // dataまたはparsedのいずれかは必須。ただし初回の明示失効は状態だけでも保存する。
    const hasData =
      (this.data != null && typeof this.data === "string") ||
      (this.parsed != null && typeof this.parsed === "object");
    const hasExpiredStateOnly = this.expired === true && this.kind === "thread_state";
    if (!hasData && !hasExpiredStateOnly) {
      return false;
    }

    // lastUpdatedは必須
    if (typeof this.lastUpdated !== "number") {
      return false;
    }

    // optional なフィールドの型チェック
    if (this.lastModified != null && typeof this.lastModified !== "number") {
      return false;
    }
    if (this.etag != null && typeof this.etag !== "string") {
      return false;
    }
    if (this.resLength != null && !Number.isFinite(this.resLength)) {
      return false;
    }
    if (this.datSize != null && !Number.isFinite(this.datSize)) {
      return false;
    }
    if (this.readcgiVer != null && !Number.isFinite(this.readcgiVer)) {
      return false;
    }
    if (this.expired != null && typeof this.expired !== "boolean") {
      return false;
    }
    if (this.fetchedAfterExpired != null && typeof this.fetchedAfterExpired !== "boolean") {
      return false;
    }

    return true;
  }
}
