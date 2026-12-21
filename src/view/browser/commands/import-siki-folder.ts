import { createLogger } from "src/app/logger";
import { container } from "src/service-container";
import {
  type BrowserCommandContext,
  getCommandToast,
} from "src/view/browser/commands/command-definition";
import { selectLocalDirectoryFiles } from "src/view/browser/utils/local-file";
import {
  importSikiFolder,
  type SikiFolderFile,
  type SikiFolderImportDeps,
  type SikiFolderImportResult,
} from "src/view/browser/utils/siki-folder-import";

const logger = createLogger("view/browser");

// 数万件の取り込みは数分かかるため、通知は数千件ごとに出して画面を埋めない。
const PROGRESS_NOTICE_INTERVAL = 2000;

let isImporting = false;

const containerDeps: SikiFolderImportDeps = {
  listLogs: (...args) => container.threadLog.listLogs(...args),
  saveLog: (...args) => container.threadLog.saveImportedLog(...args),
  getReadState: (url) => container.readState.get(url),
  setReadState: (readState) => container.readState.set(readState),
};

function toSikiFolderFile(file: File): SikiFolderFile {
  return {
    // フォルダ選択で得たファイルは、選んだフォルダ名から始まる相対パスを持つ。
    path: file.webkitRelativePath || file.name,
    size: file.size,
    lastModified: file.lastModified,
    text: () => file.text(),
  };
}

function describeResult(result: SikiFolderImportResult): string {
  const parts = [`${result.savedCount}件を保存`];
  if (result.keptExistingCount > 0) parts.push(`既存を維持${result.keptExistingCount}件`);
  if (result.unreadableCount > 0) parts.push(`本文なし${result.unreadableCount}件`);
  parts.push(`既読${result.readStateCount}件を引き継ぎ`);
  if (result.readStateWithoutLogCount > 0) {
    parts.push(`ログのない既読${result.readStateWithoutLogCount}件は除外`);
  }
  return parts.join("、");
}

/**
 * Sikiの `log` フォルダを選ばせ、中のスレッドログと既読位置をログへ取り込む。
 * 取り込み中に別の取り込みを始めると同じスレを二重に処理するため、実行中は受け付けない。
 */
export async function importSikiLogFolder(context: BrowserCommandContext): Promise<void> {
  const toast = getCommandToast(context);
  if (isImporting) {
    toast.info("Sikiログの取り込みはすでに実行中です");
    return;
  }

  const files = await selectLocalDirectoryFiles();
  if (files.length === 0) return;

  isImporting = true;
  const startedAt = Date.now();
  try {
    toast.info(`Sikiのログフォルダを取り込みます（ファイル${files.length}件）`);
    const result = await importSikiFolder(files.map(toSikiFolderFile), {
      deps: containerDeps,
      onProgress: ({ phase, done, total }) => {
        if (done % PROGRESS_NOTICE_INTERVAL !== 0 || done === total) return;
        toast.info(
          phase === "threads"
            ? `Sikiログを取り込み中: ${done}/${total}件`
            : `Siki既読を引き継ぎ中: ${done}/${total}ファイル`,
        );
      },
    });

    logger.info("[Siki取り込み] 完了", {
      ...result,
      failures: result.failures.length,
      seconds: Math.round((Date.now() - startedAt) / 1000),
    });
    toast.success(`Sikiログの取り込みが完了しました: ${describeResult(result)}`);
    if (result.failures.length > 0) {
      toast.error(
        `${result.failures.length}件のファイルを読み込めませんでした。詳細はログを確認してください`,
      );
    }
  } catch (error: unknown) {
    logger.error("[Siki取り込み] フォルダの取り込みに失敗しました", error);
    toast.error(
      `Sikiログの取り込みに失敗しました: ${error instanceof Error ? error.message : String(error)}`,
    );
  } finally {
    isImporting = false;
  }
}
