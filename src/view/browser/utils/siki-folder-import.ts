import { getThreadRecordKey } from "@chlen/chlib";
import { createLogger } from "src/app/logger";
import type { IReadState, IThreadLogService } from "src/service-container/interfaces";
import {
  buildImportedThreadUrl,
  hashImportedText,
  isImportedThreadUrl,
} from "src/view/browser/utils/imported-thread";
import { parseSikiLogDocument } from "src/view/browser/utils/siki-log";
import { parseSikiReadDb } from "src/view/browser/utils/siki-read-db";

const logger = createLogger("view/browser");

/** Sikiログの取り込みで、保存キーのURLへ付けるクエリキー。単一ファイルの取り込みと共通。 */
const SIKI_LOG_QUERY_KEY = "read_crx_siki";
const MAX_LOGGED_FAILURES = 200;

/** 選んだフォルダの中の1ファイル。`File` の代わりに最小の形でテストできる。 */
export interface SikiFolderFile {
  /** 選んだフォルダを先頭にした相対パス。区切りは `/`。 */
  path: string;
  size: number;
  lastModified: number;
  text(): Promise<string>;
}

/** `<ホスト>/<板>/<スレID>.json` の1ファイル。 */
interface SikiThreadFile {
  file: SikiFolderFile;
  /** `<ホスト>/<板>/<スレID>`。同じスレの版違いを束ねるキー。 */
  groupKey: string;
}

/** `<ホスト>/<板>/subject.json`。板の日本語名を持つ。 */
interface SikiSubjectFile {
  file: SikiFolderFile;
  boardKey: string;
}

/** `<ホスト>/<板>/read.db` の1ファイル。 */
interface SikiReadDbFile {
  file: SikiFolderFile;
  hostDir: string;
  board: string;
}

export interface SikiFolderScan {
  /** 同じスレの版違いごとにまとめた、取り込み対象のスレッドログ。 */
  threadGroups: Map<string, SikiThreadFile[]>;
  readDbFiles: SikiReadDbFile[];
  /** 板ごとのsubject.json。キーは `<ホスト>/<板>`。 */
  subjectFiles: Map<string, SikiSubjectFile>;
  /** 取り込み対象ではないファイル数（板の一覧キャッシュや画像など）。 */
  ignoredCount: number;
}

// 選んだフォルダ名を除いても `<ホスト>/<板>/<ファイル>` の3階層が残るものだけを対象にする。
// 変更理由: プロフィール直下などのファイルをスレッドと取り違えないため。
function splitSikiPath(path: string): string[] | null {
  const segments = path.split("/").filter(Boolean);
  return segments.length >= 4 ? segments.slice(-3) : null;
}

/**
 * フォルダ内のファイルを、スレッドログ・既読データ・その他に分ける。
 * 同じスレの版違い（別フォルダの同名ファイルなど）は `groupKey` でまとめる。
 */
export function scanSikiFolder(files: readonly SikiFolderFile[]): SikiFolderScan {
  const threadGroups = new Map<string, SikiThreadFile[]>();
  const readDbFiles: SikiReadDbFile[] = [];
  const subjectFiles = new Map<string, SikiSubjectFile>();
  let ignoredCount = 0;

  for (const file of files) {
    const segments = splitSikiPath(file.path);
    const [hostDir, board, fileName] = segments ?? [];
    if (!hostDir || !board || !fileName) {
      ignoredCount += 1;
      continue;
    }

    if (fileName === "read.db") {
      readDbFiles.push({ file, hostDir, board });
      continue;
    }

    if (fileName === "subject.json") {
      const boardKey = `${hostDir}/${board}`;
      // 同じ板が複数フォルダにあれば、新しいほうの板名を使う。
      const current = subjectFiles.get(boardKey);
      if (!current || file.lastModified > current.file.lastModified) {
        subjectFiles.set(boardKey, { file, boardKey });
      }
      continue;
    }

    const threadId = /^(\d+)\.json$/.exec(fileName)?.[1];
    if (!threadId) {
      ignoredCount += 1;
      continue;
    }

    const groupKey = `${hostDir}/${board}/${threadId}`;
    const group = threadGroups.get(groupKey);
    if (group) group.push({ file, groupKey });
    else threadGroups.set(groupKey, [{ file, groupKey }]);
  }

  return { threadGroups, readDbFiles, subjectFiles, ignoredCount };
}

/** 版違いのうち、レスが多いと見込める順（大きいファイル、同じなら新しいファイル）に並べる。 */
function sortByLikelyCompleteness(group: readonly SikiThreadFile[]): SikiThreadFile[] {
  return [...group].sort(
    (a, b) => b.file.size - a.file.size || b.file.lastModified - a.file.lastModified,
  );
}

/** 同じスレかどうかを、5chのサーバー移転やプロトコルの違いに依らず判定するキー。 */
export function getSikiThreadRecordKey(threadUrl: string): string {
  const key = getThreadRecordKey(threadUrl);
  if (key) return key;

  // アプリが対応していない掲示板は、ホストとパスで同一スレと見なす。
  const url = new URL(threadUrl);
  return `${url.hostname.toLowerCase()}${url.pathname}`;
}

interface KnownLog {
  url: string;
  resLength: number;
  lastUpdated: number;
}

/** 既存のログより良い版（レスが多い、同じなら新しい）かどうか。 */
function isBetterVersion(
  candidate: { resLength: number; lastUpdated: number },
  known: KnownLog,
): boolean {
  if (candidate.resLength !== known.resLength) return candidate.resLength > known.resLength;
  return candidate.lastUpdated > known.lastUpdated;
}

export interface SikiFolderImportDeps {
  listLogs: IThreadLogService["listLogs"];
  saveLog: IThreadLogService["saveImportedLog"];
  getReadState(url: string): Promise<IReadState | undefined>;
  setReadState(readState: IReadState): Promise<void>;
}

export interface SikiFolderImportProgress {
  phase: "threads" | "readStates";
  done: number;
  total: number;
}

/** 取り込んだログがある板。板一覧の元になる。 */
export interface SikiImportedBoard {
  /** Sikiのフォルダ構成での `<ホスト>/<板>`。 */
  boardKey: string;
  /** ホスト側のフォルダ名。板一覧のカテゴリに使う。 */
  hostDir: string;
  boardUrl: string;
  /** subject.json から読んだ板名。無ければ板のフォルダ名。 */
  title: string;
}

export interface SikiFolderImportFailure {
  path: string;
  message: string;
}

export interface SikiFolderImportResult {
  /** 新しく保存した、または既存より良い版へ置き換えたスレ数。 */
  savedCount: number;
  /** 既存のログのほうが良い版（または同じ版）だったため、保存しなかったスレ数。 */
  keptExistingCount: number;
  /** 読み取れる本文がなく、取り込めなかったスレ数（取得失敗の記録だけのファイルなど）。 */
  unreadableCount: number;
  /** ログを取り込んだ板。 */
  boards: SikiImportedBoard[];
  /** 引き継いだ既読位置の数。 */
  readStateCount: number;
  /** 取り込んだログを持たないため、引き継げなかった既読位置の数。 */
  readStateWithoutLogCount: number;
  ignoredCount: number;
  /** 中断された場合 true。 */
  aborted: boolean;
  /** 壊れたJSONや保存の失敗など、利用者が確認すべき失敗。 */
  failures: SikiFolderImportFailure[];
  /** 本文を読み取れなかったファイル（取得失敗の記録だけのものなど）。想定内なので失敗とは分ける。 */
  unreadableFiles: SikiFolderImportFailure[];
}

export interface SikiFolderImportOptions {
  signal?: AbortSignal;
  onProgress?: (progress: SikiFolderImportProgress) => void;
  deps: SikiFolderImportDeps;
}

function toMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** 保存済みの取り込みログを、同じスレかどうかの判定に使うキーで引けるようにする。 */
async function loadKnownLogs(deps: SikiFolderImportDeps): Promise<Map<string, KnownLog>> {
  const known = new Map<string, KnownLog>();
  for (const log of await deps.listLogs()) {
    // 通信で取得した通常のスレログは、取り込みログとは別物として扱う。
    if (!isImportedThreadUrl(log.url)) continue;
    known.set(getSikiThreadRecordKey(log.threadUrl), {
      url: log.url,
      resLength: log.resLength ?? 0,
      lastUpdated: log.lastUpdated,
    });
  }
  return known;
}

/**
 * Sikiの `log` フォルダを、ログDBへ取り込む。
 *
 * - 同じスレの版違いは1件へ集約する。レスが一番多い版を採り、同数なら新しい版を採る。
 *   別のフォルダを続けて取り込んでも、保存済みのログと比べて良いほうだけが残る。
 * - 板ごとの `read.db` から既読位置を引き継ぐ。
 *
 * 変更理由: 数万件・数GBのログを1つずつ選ばずに、フォルダごと閲覧用のログへ移せるようにする。
 * 本文はメモリへ登録せず、ログDBへ保存してから必要なときに読み戻す。
 */
export async function importSikiFolder(
  files: readonly SikiFolderFile[],
  options: SikiFolderImportOptions,
): Promise<SikiFolderImportResult> {
  const { signal, onProgress, deps } = options;
  const scan = scanSikiFolder(files);
  const result: SikiFolderImportResult = {
    savedCount: 0,
    keptExistingCount: 0,
    unreadableCount: 0,
    boards: [],
    readStateCount: 0,
    readStateWithoutLogCount: 0,
    ignoredCount: scan.ignoredCount,
    aborted: false,
    failures: [],
    unreadableFiles: [],
  };

  const knownLogs = await loadKnownLogs(deps);
  const boardTitles = await loadBoardTitles(scan.subjectFiles, result);
  const boards = new Map<string, SikiImportedBoard>();
  // read.db は `<ホスト>/<板>/<スレID>` で引くため、取り込んだ（または既存の）ログのURLを控える。
  const logByGroupKey = new Map<string, { url: string; resLength: number }>();

  const total = scan.threadGroups.size;
  let done = 0;
  for (const [groupKey, group] of scan.threadGroups) {
    if (signal?.aborted) {
      result.aborted = true;
      break;
    }

    await importThreadGroup(groupKey, group, {
      deps,
      knownLogs,
      logByGroupKey,
      result,
      boardTitles,
      boards,
    });
    done += 1;
    onProgress?.({ phase: "threads", done, total });
  }

  result.boards = [...boards.values()];

  if (!result.aborted) {
    await importReadStates(scan.readDbFiles, { deps, logByGroupKey, result, signal, onProgress });
  }

  // 件数が多いときにログが膨らまないよう、先頭だけを出す。
  if (result.failures.length > 0) {
    logger.error("[Siki取り込み] 取り込めなかったファイルがあります", {
      count: result.failures.length,
      failures: result.failures.slice(0, MAX_LOGGED_FAILURES),
    });
  }
  if (result.unreadableFiles.length > 0) {
    logger.warn("[Siki取り込み] 本文を読み取れなかったファイルがあります", {
      count: result.unreadableFiles.length,
      files: result.unreadableFiles.slice(0, MAX_LOGGED_FAILURES),
    });
  }
  return result;
}

interface ThreadImportContext {
  deps: SikiFolderImportDeps;
  knownLogs: Map<string, KnownLog>;
  logByGroupKey: Map<string, { url: string; resLength: number }>;
  result: SikiFolderImportResult;
  boardTitles: Map<string, string>;
  boards: Map<string, SikiImportedBoard>;
}

/** 板ごとのsubject.jsonから板名を読む。読めない板は板のフォルダ名を板名にする。 */
async function loadBoardTitles(
  subjectFiles: SikiFolderScan["subjectFiles"],
  result: SikiFolderImportResult,
): Promise<Map<string, string>> {
  const titles = new Map<string, string>();
  for (const { file, boardKey } of subjectFiles.values()) {
    try {
      const json = JSON.parse(await file.text()) as { title?: unknown };
      if (typeof json.title === "string" && json.title.trim() !== "") {
        titles.set(boardKey, json.title.trim());
      }
    } catch (error: unknown) {
      result.failures.push({
        path: file.path,
        message: `板名を読み込めません: ${toMessage(error)}`,
      });
    }
  }
  return titles;
}

async function importThreadGroup(
  groupKey: string,
  group: readonly SikiThreadFile[],
  { deps, knownLogs, logByGroupKey, result, boardTitles, boards }: ThreadImportContext,
): Promise<void> {
  const [hostDir = "", board = ""] = groupKey.split("/");
  const boardKey = `${hostDir}/${board}`;
  // 大きい版から順に試し、読めなければ次の版へ進む（最大の版が取得失敗の記録だけの場合に備える）。
  for (const { file } of sortByLikelyCompleteness(group)) {
    let json: unknown;
    try {
      json = JSON.parse(await file.text()) as unknown;
    } catch (error: unknown) {
      // 壊れたJSONはログの破損なので、利用者が確認すべき失敗として扱う。
      result.failures.push({
        path: file.path,
        message: `JSONを読み込めません: ${toMessage(error)}`,
      });
      continue;
    }

    let parsed: ReturnType<typeof parseSikiLogDocument>;
    try {
      parsed = parseSikiLogDocument(json, file.path, { allowUnknownLocation: true });
    } catch (error: unknown) {
      // locationや本文がないのは、取得に失敗した記録だけのファイルなど。失敗ではなく読み取れない版とする。
      result.unreadableFiles.push({ path: file.path, message: toMessage(error) });
      continue;
    }

    const recordKey = getSikiThreadRecordKey(parsed.threadUrl);
    const known = knownLogs.get(recordKey);
    const candidate = {
      resLength: parsed.responses.length,
      lastUpdated: parsed.fetchedAt ?? file.lastModified,
    };

    if (known && !isBetterVersion(candidate, known)) {
      result.keptExistingCount += 1;
      logByGroupKey.set(groupKey, { url: known.url, resLength: known.resLength });
      return;
    }

    // 同じ板のスレは、サーバーのホストが違っても1つの板として並ぶよう、最初に見た板URLへ揃える。
    // 変更理由: 5chは移転でホストが変わり、同じ板のログが複数の板URLに散らばるため。
    const knownBoard = boards.get(boardKey);
    const boardUrl = knownBoard?.boardUrl ?? parsed.boardUrl ?? "";
    if (!knownBoard) {
      boards.set(boardKey, {
        boardKey,
        hostDir,
        boardUrl,
        title: boardTitles.get(boardKey) ?? board,
      });
    }

    // 保存済みと同じスレなら同じキーへ上書きし、一覧に重複させない。
    const url =
      known?.url ??
      buildImportedThreadUrl(SIKI_LOG_QUERY_KEY, parsed.threadUrl, hashImportedText(recordKey));
    try {
      await deps.saveLog({
        key: url,
        threadUrl: url,
        title: parsed.title,
        boardUrl,
        boardTitle: boardTitles.get(boardKey),
        responses: parsed.responses,
        lastUpdated: candidate.lastUpdated,
      });
    } catch (error: unknown) {
      result.failures.push({
        path: file.path,
        message: `ログへ保存できません: ${toMessage(error)}`,
      });
      return;
    }

    knownLogs.set(recordKey, { url, ...candidate });
    logByGroupKey.set(groupKey, { url, resLength: candidate.resLength });
    result.savedCount += 1;
    // 版違いのうち読めた最良の版だけを保存すれば十分なので、残りの版は読まない。
    return;
  }

  result.unreadableCount += 1;
}

interface ReadStateImportContext {
  deps: SikiFolderImportDeps;
  logByGroupKey: Map<string, { url: string; resLength: number }>;
  result: SikiFolderImportResult;
  signal: AbortSignal | undefined;
  onProgress: SikiFolderImportOptions["onProgress"];
}

async function importReadStates(
  readDbFiles: readonly SikiReadDbFile[],
  { deps, logByGroupKey, result, signal, onProgress }: ReadStateImportContext,
): Promise<void> {
  let done = 0;
  for (const { file, hostDir, board } of readDbFiles) {
    if (signal?.aborted) {
      result.aborted = true;
      return;
    }

    try {
      const records = parseSikiReadDb(await file.text(), file.path);
      for (const record of records) {
        const log = logByGroupKey.get(`${hostDir}/${board}/${record.threadKey}`);
        if (!log) {
          result.readStateWithoutLogCount += 1;
          continue;
        }

        // 1件の失敗で、同じread.dbの残りの既読を落とさないよう、スレごとに区切る。
        try {
          // 別のフォルダで先に引き継いだ既読位置が、より先まで進んでいれば残す。
          const stored = await deps.getReadState(log.url);
          if (stored && stored.last >= record.currentRead) continue;

          await deps.setReadState({
            url: log.url,
            last: record.currentRead,
            read: record.currentRead,
            received: Math.max(record.currentRead, log.resLength),
            offset: null,
            date: record.lastReadAt ?? Date.now(),
          });
          result.readStateCount += 1;
        } catch (error: unknown) {
          result.failures.push({
            path: `${file.path}#${record.threadKey}`,
            message: `既読を引き継げません: ${toMessage(error)}`,
          });
        }
      }
    } catch (error: unknown) {
      // read.db そのものを読めない場合。
      result.failures.push({
        path: file.path,
        message: `既読を読み込めません: ${toMessage(error)}`,
      });
    }

    done += 1;
    onProgress?.({ phase: "readStates", done, total: readDbFiles.length });
  }
}
