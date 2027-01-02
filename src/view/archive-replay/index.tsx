import "src/view/browser/styles/index.css";

import { createRoot } from "react-dom/client";
import { bootView } from "src/app/boot";
import { installDebugApi } from "src/app/debug/debug-api";
import { installConsoleCapture, installRuntimeErrorCapture } from "src/app/debug/debug-log";
import { installLogFile } from "src/app/debug/log-file";
import { installLogPersistence } from "src/app/debug/log-persistence";
import { createLogger } from "src/app/logger";
import { ArchiveReplayWindow } from "src/features/archive-replay/ui/ArchiveReplayWindow";

const logger = createLogger("view/archive-replay");

// 変更理由: この窓だけ記録の仕組みがなく、準備や読み込みの失敗の理由が、窓を閉じると追えなかった。
// メインの窓と同じ保存先へ残し、外部CLIからも --target replay で読めるようにする。
installConsoleCapture();
installRuntimeErrorCapture();
installLogPersistence();
installLogFile();
installDebugApi();

// 過去実況窓は旧互換のwindow.appを使わないため、src/appを経由せず起動処理だけを呼ぶ。
void bootView("/view/archive-replay.html", () => {
  const root = document.getElementById("root");
  if (!root) {
    logger.error("root要素が見つかりません");
    return;
  }
  createRoot(root).render(<ArchiveReplayWindow />);
});
