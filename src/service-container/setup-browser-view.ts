import { isViewerBuild } from "src/app/build-flags";
import { createBoardResponseLimitService } from "src/core/board/BoardResponseLimitService";
import { createBoardSettingFetcher } from "src/core/board/BoardSettingFetcher";
import { createBoardTitleSolver } from "src/core/board/BoardTitleSolver";
import { createOpenedBoards } from "src/core/board/OpenedBoards";
import * as History from "src/core/history/History";
import * as WriteHistory from "src/core/history/WriteHistory";
import Cache from "src/core/storage/Cache";
import { container } from "src/service-container/Container";
import { setupViewerServices } from "src/service-container/setup-viewer";

/**
 * メインのブラウザ画面（src/view/browser）だけが使うサービスを登録する（Phase E、計画書 §3.6）。
 *
 * setupContainer は overlay・replay の画面も起動時に呼ぶ。ここで登録する履歴・ログ・板名の解決などを
 * setupContainer に入れると、使わない replay.js にも core の実装が入り、約 12KB 増えたため分けた。
 * setupContainer の後（container.config の登録後）に、描画より前に呼ぶ。
 */
export function setupBrowserViewServices(): void {
  container.history = {
    add: History.add,
    remove: History.remove,
    removeThread: History.removeThread,
    get: History.get,
    getByUrl: History.getByUrl,
    getAll: History.getAll,
    clear: History.clear,
  };
  container.writeHistory = {
    add: WriteHistory.add,
    update: WriteHistory.update,
    remove: WriteHistory.remove,
    get: WriteHistory.get,
    getByUrl: WriteHistory.getByUrl,
    getAll: WriteHistory.getAll,
    clear: WriteHistory.clear,
  };
  // config は setupContainer で登録した container.config を使う。
  container.openedBoards = createOpenedBoards(container);
  // 板名とレス上限は同じ板設定を読むため、取得とキャッシュを共有する。
  const boardSettingFetcher = createBoardSettingFetcher();
  container.boardTitle = createBoardTitleSolver(container, boardSettingFetcher);
  container.boardResponseLimit = createBoardResponseLimitService(boardSettingFetcher);
  // 静的メソッドを切り離して渡すと this が外れるため、Cache を通して呼ぶ関数で包む。
  container.threadLog = {
    listLogs: (...args) => Cache.listLogs(...args),
    scanLogResponsesPage: (...args) => Cache.scanLogResponsesPage(...args),
    scanLogResponsesOf: (...args) => Cache.scanLogResponsesOf(...args),
    findLogUrlsByNormalizedText: (...args) => Cache.findLogUrlsByNormalizedText(...args),
    searchLogsPage: (...args) => Cache.searchLogsPage(...args),
    deleteLog: (url) => Cache.deleteLog(url),
    deleteLogs: () => Cache.deleteLogs(),
    getLogArchiveRecords: () => Cache.getLogArchiveRecords(),
    replaceLogArchiveRecords: (...args) => Cache.replaceLogArchiveRecords(...args),
    saveImportedLog: (...args) => Cache.saveImportedLog(...args),
    getImportedLog: (...args) => Cache.getImportedLog(...args),
  };
  container.imgurImages = {
    getDeletableImageUrls: async (imageUrls) => {
      // 変更理由: 投稿画像の削除は明示操作のときだけ読み込み、通常起動時にImgur API層を初期化しない。
      const { getImgurDeletableImageUrls } =
        await import("src/features/media/application/imgur-deletehash");
      return getImgurDeletableImageUrls(imageUrls);
    },
    deleteImages: async (imageUrls) => {
      const { deleteImgurImages } = await import("src/features/media/application/imgur-deletehash");
      return deleteImgurImages(imageUrls);
    },
  };
  if (isViewerBuild) setupViewerServices();
}
