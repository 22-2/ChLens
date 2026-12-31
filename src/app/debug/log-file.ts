/**
 * 重要な記録を、端末のログフォルダーにあるファイルへ残す（Tauri版だけ）。
 *
 * 変更理由: IndexedDBのログはアプリの中からしか読めず、デバッグ接続を有効にせずに起動した
 * ときの不具合は、後から外部のCLIやエージェントで調べられなかった。アプリを起動し直さずに
 * 読めるよう、原因調査に要る記録だけを1行1件のJSONで書き出す。
 */
import { invoke } from "@tauri-apps/api/core";
import type { DebugLogEntry } from "src/app/debug/debug-log";
import { type LogBatch, startLogBatch } from "src/app/debug/log-batch";
import { formatJstTimestamp } from "src/app/debug/log-persistence";
import { isTauriRuntime } from "src/app/platform/runtime";

/** 自動で動いたり止まったりするため、利用者の報告だけでは理由が分からない機能。 */
const KEPT_CATEGORIES: ReadonlySet<string> = new Set(["auto-refresh", "comment-overlay"]);

/** 警告・エラーと、自動更新・コメント実況が動いた・止まった理由だけを残す。 */
function isWorthKeeping({ level, category }: DebugLogEntry): boolean {
  return level === "error" || level === "warn" || KEPT_CATEGORIES.has(category);
}

const URL_PATTERN = /(https?):\/\/([^\s/"'\\?#]+)[^\s"'\\]*/gi;
const ENCODED_URL_PATTERN = /https?%3A%2F%2F[^\s"'\\&]*/gi;

/**
 * 閲覧先が分からないよう、URLはホスト名だけを残す。
 * アプリ自身のURLはエラーの発生位置（ファイル名と行番号）なので残す。
 */
export function redactUrls(text: string, appOrigin: string): string {
  return text
    .replace(ENCODED_URL_PATTERN, "…")
    .replace(URL_PATTERN, (url: string, scheme: string, authority: string) => {
      if (`${scheme}://${authority}` === appOrigin) return url;
      return `${scheme}://${authority.replace(/^.*@/, "")}/…`;
    });
}

export function formatLogFileLine(entry: DebugLogEntry, page: string, appOrigin: string): string {
  const { time, level, category, message, data, stack } = entry;
  return redactUrls(
    JSON.stringify({ at: formatJstTimestamp(time), level, category, page, message, data, stack }),
    appOrigin,
  );
}

let activeBatch: LogBatch | null = null;

/** 重要な記録をファイルへ書き始める。解除関数を返す。 */
export function installLogFile(target: Window = window): () => void {
  if (!isTauriRuntime()) return () => undefined;
  if (activeBatch) return () => undefined;

  const { origin, pathname } = target.location;
  const batch = startLogBatch({
    target,
    accepts: isWorthKeeping,
    write: (entries) =>
      invoke("append_debug_log_file", {
        lines: entries.map((entry) => formatLogFileLine(entry, pathname, origin)),
      }),
    failureMessage: "ログファイルへの保存に失敗しました",
  });
  activeBatch = batch;
  return () => {
    batch.stop();
    activeBatch = null;
  };
}

/** 書き出したログファイルを消す。Tauri版以外では何もしない。 */
export async function clearLogFile(): Promise<void> {
  if (!isTauriRuntime()) return;
  // 書き込み待ちの古い記録が、消した直後のファイルへ書かれないようにする。
  await activeBatch?.flush();
  await invoke("clear_debug_log_file");
}
