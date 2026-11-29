import { createLogger } from "src/app/logger";
import {
  type BrowserCommandContext,
  getCommandToast,
} from "src/view/browser/commands/command-definition";
import { tabActions } from "src/view/browser/state/tabs/tab-store-actions";
import {
  importLogFiles,
  type LogImportFailure,
  type LogImportFormat,
  selectLogImportFiles,
} from "src/view/browser/utils/log-import";

const logger = createLogger("view/browser");

function joinFileNames(failures: readonly LogImportFailure[]): string {
  return failures.map(({ fileName }) => fileName).join("、");
}

/**
 * ログファイルを選ばせ、ログとして保存してから新しいタブで開く。
 * Sikiログとdatで共通の入口にして、複数選択・保存・通知の挙動を揃える。
 */
export async function openLogFiles(
  context: BrowserCommandContext,
  format: LogImportFormat,
): Promise<void> {
  const files = await selectLogImportFiles(format);
  if (files.length === 0) {
    return;
  }

  const { imported, failures, saveFailures } = await importLogFiles(format, files);
  const toast = getCommandToast(context);

  for (const { page } of imported) {
    // 変更理由: ファイルから読んだ本文は通信で再取得できないため、取り込み時に登録・保存してから
    // 通常のスレッドタブ経路へ渡し、検索・アンカー・NG表示を共有する。
    context.dispatch(tabActions.openInNewTab(page));
  }

  for (const failure of failures) {
    logger.error(`${format.label}を開けませんでした`, {
      fileName: failure.fileName,
      error: failure.error,
    });
  }
  for (const failure of saveFailures) {
    logger.error(`${format.label}をログへ保存できませんでした`, {
      fileName: failure.fileName,
      error: failure.error,
    });
  }

  if (imported.length > 0) {
    toast.success(
      imported.length === 1
        ? `${format.label}「${imported[0]?.title}」を開きました`
        : `${format.label}を${imported.length}件開きました`,
    );
  }

  if (saveFailures.length > 0) {
    toast.error(
      `${format.label}は開きましたが、ログへ保存できませんでした: ${joinFileNames(saveFailures)}`,
    );
  }

  const [firstFailure] = failures;
  if (!firstFailure) {
    return;
  }
  // 1件だけ選んだ場合は原因をそのまま見せ、複数の場合はファイル名で失敗分を示す。
  toast.error(
    files.length === 1 && firstFailure.error instanceof Error
      ? firstFailure.error.message
      : `${failures.length}件の${format.label}を開けませんでした: ${joinFileNames(failures)}`,
  );
}
