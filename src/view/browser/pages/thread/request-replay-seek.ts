import { createLogger } from "src/app/logger";
import {
  type ArchiveReplaySeekRequest,
  requestArchiveReplaySeek,
} from "src/features/archive-replay/platform";
import type { IToastService } from "src/service-container/interfaces";

const logger = createLogger("view/browser");

/**
 * スレ画面で選んだレスの時刻へ、過去実況の再生位置を移すよう求める。
 *
 * 変更理由: 再生窓とスレ画面は別WebViewなので、レスのDOM位置ではなく
 * スレURLと絶対レス番号を渡して、読み込み済みタイムライン側で時刻へ変換する。
 *
 * @param toast 分離ウィンドウでも操作した窓へ失敗を出せるよう、そのタブの通知先を渡す。
 */
export function requestReplaySeekToResponse(
  request: ArchiveReplaySeekRequest,
  toast: Pick<IToastService, "error">,
): void {
  void requestArchiveReplaySeek(request).catch((error: unknown) => {
    logger.error("ThreadViewからのシーク要求に失敗しました", { ...request, error });
    toast.error("過去実況再生窓へ移動できませんでした");
  });
}
