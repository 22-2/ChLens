import { createLogger } from "src/app/logger";
import { container } from "src/service-container";
import type { ThreadPage } from "src/view/browser/types";
import {
  getImportedThread,
  type ImportedThread,
  isImportedThreadUrl,
  type ParsedImportedLog,
  registerImportedThread,
  rememberImportedThread,
} from "src/view/browser/utils/imported-thread";
import { selectLocalFiles } from "src/view/browser/utils/local-file";

const logger = createLogger("view/browser");

/** 取り込みに使うファイルの読み取り口。テストでは File の代わりに最小の形を渡せる。 */
export type LogImportFile = Pick<File, "name" | "text" | "arrayBuffer">;

/**
 * ログファイルの取り込み形式（Sikiログ・datなど）。
 * 形式ごとに違うのは、選べるファイルの種類と解析だけ。複数選択・ログへの保存・
 * タブで開く処理・通知は、形式によらず `importLogFiles` で共通にする。
 */
export interface LogImportFormat {
  /** 通知とログに出す呼び名。例: "Sikiログ" */
  label: string;
  /** ファイル選択に渡す accept。 */
  accept: string;
  /** 取り込んだスレッドのURLへ付けるクエリキー。 */
  queryKey: string;
  parseFile(file: LogImportFile): Promise<ParsedImportedLog>;
}

export interface LogImportFailure {
  fileName: string;
  error: unknown;
}

export interface LogImportResult {
  /** 取り込めたスレッド。選択順に並ぶ。 */
  imported: Array<{ page: ThreadPage; title: string }>;
  /** 解析できなかったファイル。 */
  failures: LogImportFailure[];
  /** 開けたが、ログへの保存に失敗したファイル。 */
  saveFailures: LogImportFailure[];
}

/** 形式に合うファイルを、複数選択できる状態で選ばせる。選ばなければ空配列。 */
export function selectLogImportFiles(format: LogImportFormat): Promise<File[]> {
  return selectLocalFiles(format.accept);
}

async function saveImportedLog(page: ThreadPage, parsed: ParsedImportedLog): Promise<void> {
  await container.threadLog.saveImportedLog({
    key: page.threadUrl,
    threadUrl: page.threadUrl,
    title: parsed.title,
    boardUrl: parsed.boardUrl ?? "",
    responses: parsed.responses,
  });
}

/**
 * 選ばれたログファイルを選択順に取り込む。
 * 変更理由: 1つが壊れていても残りは取り込めるよう、失敗は投げずに集めて呼び出し側へ返す。
 */
export async function importLogFiles(
  format: LogImportFormat,
  files: readonly LogImportFile[],
): Promise<LogImportResult> {
  const result: LogImportResult = { imported: [], failures: [], saveFailures: [] };

  for (const file of files) {
    let parsed: ParsedImportedLog;
    try {
      parsed = await format.parseFile(file);
    } catch (error: unknown) {
      result.failures.push({ fileName: file.name, error });
      continue;
    }

    // 保存に失敗しても本文は読めているので、メモリへ登録して開けるようにする。
    const page = registerImportedThread(format.queryKey, parsed.threadUrl, parsed);
    result.imported.push({ page, title: parsed.title });
    try {
      await saveImportedLog(page, parsed);
    } catch (error: unknown) {
      result.saveFailures.push({ fileName: file.name, error });
    }
  }

  return result;
}

/**
 * 取り込んだスレッドの本文を返す。メモリになければログDBから読み戻す。
 * 変更理由: 再起動やタブの復元後も、ログ一覧から取り込んだログを開き直せるようにするため。
 */
export async function loadImportedThread(threadUrl: string): Promise<ImportedThread | null> {
  const remembered = getImportedThread(threadUrl);
  if (remembered || !isImportedThreadUrl(threadUrl)) return remembered;

  try {
    const saved = await container.threadLog.getImportedLog(threadUrl);
    if (!saved) return null;

    // 保存形式の本文は IRes と同じ形で書き込んだもの。読み戻した値はそのまま表示へ渡す。
    const imported = {
      title: saved.title,
      responses: saved.responses as ImportedThread["responses"],
    };
    rememberImportedThread(threadUrl, imported);
    return imported;
  } catch (error: unknown) {
    logger.error("取り込み済みログの読み込みに失敗しました", { threadUrl, error });
    return null;
  }
}
