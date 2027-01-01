import "src/view/browser/styles/foundation/tokens.css";
import "src/view/browser/styles/foundation/themes.css";
import "src/features/comment-overlay/ui/OverlayStage.css";
import "./styles.css";

import { createRoot } from "react-dom/client";
import { installDebugApi } from "src/app/debug/debug-api";
import { installConsoleCapture, installRuntimeErrorCapture } from "src/app/debug/debug-log";
import { installLogFile } from "src/app/debug/log-file";
import { installLogPersistence } from "src/app/debug/log-persistence";

import { OverlayApp } from "./OverlayApp";

// 変更理由: この窓だけ記録の仕組みがなく、描画が例外で消えても原因がどこにも残らなかった。
// メインの窓と同じ保存先へ残し、外部CLIからも --target overlay で読めるようにする。
installConsoleCapture();
installRuntimeErrorCapture();
installLogPersistence();
installLogFile();
installDebugApi();

const root = document.getElementById("root");
if (!root) {
  throw new Error("ChLens コメントOverlayのroot要素が見つかりません");
}

createRoot(root).render(<OverlayApp />);
