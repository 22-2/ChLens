import { useCallback, useEffect, useState } from "react";
import { CHLENS_BUILD_INFO } from "src/app/build-info";
import { collectEnvironmentInfo, formatEnvironmentInfo } from "src/app/debug/environment-info";
import { clearLogFile } from "src/app/debug/log-file";
import {
  clearPersistedLogs,
  flushPersistedLogs,
  formatPersistedLog,
  MAX_PERSISTED_ENTRIES,
  type PersistedLogEntry,
  readPersistedLogs,
} from "src/app/debug/log-persistence";
import { createLogger } from "src/app/logger";
import { container } from "src/service-container/index";
import { BuildInfoList } from "src/view/browser/components/BuildInfoList";
import { SettingsGroup, SettingsGroupActions } from "src/view/browser/pages/settings/SettingsGroup";
import { Button } from "src/view/browser/ui/Button";
import { SettingRow } from "src/view/browser/ui/FormControls";
import { downloadBlob } from "src/view/browser/utils/blob-download";
import { copyText } from "src/view/browser/utils/clipboard";

const logger = createLogger("view/settings");

// 画面には直近だけを出す。全件はコピーや保存で取り出す。
const VISIBLE_ENTRY_COUNT = 100;

function buildDebugLogFilename(now = new Date()): string {
  const pad2 = (value: number): string => value.toString().padStart(2, "0");
  const date = `${now.getFullYear()}${pad2(now.getMonth() + 1)}${pad2(now.getDate())}`;
  const time = `${pad2(now.getHours())}${pad2(now.getMinutes())}${pad2(now.getSeconds())}`;
  return `chlens-debug-log-${date}-${time}.txt`;
}

/**
 * 保存済みのデバッグログを画面で確認し、コピー・保存・削除できるようにする。
 *
 * 変更理由: ログを永続化しても、取り出す手段が開発者ツール経由だけだと不具合報告に添付しにくい。
 * 設定画面から利用者自身がコピーや保存をできるようにする。
 */
export function DebugLogPanel() {
  const [entries, setEntries] = useState<PersistedLogEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      await flushPersistedLogs();
      setEntries(await readPersistedLogs({ limit: VISIBLE_ENTRY_COUNT }));
    } catch (error) {
      logger.error("デバッグログの読み込みに失敗しました", error);
      container.toast.error("デバッグログの読み込みに失敗しました");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  // コピーと保存は、画面の100件ではなく保存済みの全件を対象にする。
  // 変更理由: 不具合報告では、ログと一緒に実行環境も取り出せるよう、末尾へ環境情報を付ける。
  // 画面の表示には付けず、貼り付けに使うコピーと保存だけに含める。
  const readAllText = useCallback(async (): Promise<string> => {
    await flushPersistedLogs();
    const all = await readPersistedLogs({ limit: MAX_PERSISTED_ENTRIES });
    const logText = all.map(formatPersistedLog).join("\n");
    return [logText, formatEnvironmentInfo(collectEnvironmentInfo())].filter(Boolean).join("\n\n");
  }, []);

  const handleCopy = useCallback(async () => {
    setBusy(true);
    try {
      await copyText(await readAllText());
      container.toast.success("デバッグログをコピーしました");
    } catch (error) {
      logger.error("デバッグログのコピーに失敗しました", error);
      container.toast.error("デバッグログのコピーに失敗しました");
    } finally {
      setBusy(false);
    }
  }, [readAllText]);

  const handleSave = useCallback(async () => {
    setBusy(true);
    try {
      const blob = new Blob([await readAllText()], { type: "text/plain;charset=utf-8" });
      downloadBlob(blob, buildDebugLogFilename());
      container.toast.success("デバッグログを保存しました");
    } catch (error) {
      logger.error("デバッグログの保存に失敗しました", error);
      container.toast.error("デバッグログの保存に失敗しました");
    } finally {
      setBusy(false);
    }
  }, [readAllText]);

  const handleClear = useCallback(async () => {
    // 原因調査の手がかりを消す操作なので、誤操作防止の確認を挟む。
    if (!window.confirm("保存済みのデバッグログをすべて削除します。よろしいですか？")) {
      return;
    }
    setBusy(true);
    try {
      await clearPersistedLogs();
      // 利用者から見れば同じログなので、アプリの外に書き出した分も一緒に消す。
      await clearLogFile();
      setEntries([]);
      container.toast.success("デバッグログを削除しました");
    } catch (error) {
      logger.error("デバッグログの削除に失敗しました", error);
      container.toast.error("デバッグログの削除に失敗しました");
    } finally {
      setBusy(false);
    }
  }, []);

  return (
    <>
      {/* 変更理由: 不具合の報告で版を聞き直さないよう、「ChLensについて」と同じ版の情報をここにも置く。 */}
      <SettingsGroup
        title="ビルド情報"
        description="「ChLensについて」と同じ表記です。不具合を報告するときに添えてください。"
      >
        <BuildInfoList info={CHLENS_BUILD_INFO} />
      </SettingsGroup>
      <SettingsGroup
        title="デバッグログ"
        description={`エラーや警告などの記録を最大${MAX_PERSISTED_ENTRIES}件まで保存しています。不具合の報告にはコピーか保存をご利用ください。`}
      >
        <SettingRow
          htmlFor="settings-debug-log-entries"
          label={`直近${VISIBLE_ENTRY_COUNT}件`}
          description="コピーと保存では、保存済みのすべてのログと、末尾の実行環境の情報を取り出します。"
          layout="stacked"
        >
          <textarea
            id="settings-debug-log-entries"
            readOnly
            rows={12}
            aria-label="デバッグログ（直近）"
            value={entries.map(formatPersistedLog).join("\n")}
            placeholder={loading ? "読み込み中…" : "保存されたログはありません"}
          />
        </SettingRow>
        <SettingsGroupActions>
          <Button onClick={() => void reload()} loading={loading}>
            更新
          </Button>
          <Button onClick={() => void handleCopy()} disabled={busy}>
            すべてコピー
          </Button>
          <Button onClick={() => void handleSave()} disabled={busy}>
            ファイルに保存
          </Button>
          <Button variant="danger" onClick={() => void handleClear()} disabled={busy}>
            ログを削除
          </Button>
        </SettingsGroupActions>
      </SettingsGroup>
    </>
  );
}
