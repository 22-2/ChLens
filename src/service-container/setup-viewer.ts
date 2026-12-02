import {
  createViewerBBSMenuService,
  createViewerBoardService,
  type ViewerBoardRepository,
} from "src/core/board/viewer-board-service";
import { getTauriRepositories } from "src/core/storage/TauriDrizzleBridge";
import { container } from "src/service-container/Container";

/**
 * 閲覧専用ビルドのサービスを登録する。通常ビルドでは呼ばない。
 *
 * 変更理由: 板一覧とスレ一覧を、掲示板への通信ではなく同梱ログから返すため、
 * 通常のサービスを差し替える。setupContainer と setupBrowserViewServices の後に呼ぶ。
 */
export function setupViewerServices(): void {
  const repository: ViewerBoardRepository = {
    listBoards: async () => (await getTauriRepositories()).tauriViewerRepository.listBoards(),
    listBoardThreads: async (boardUrl) =>
      (await getTauriRepositories()).tauriViewerRepository.listBoardThreads(boardUrl),
    getReadStatesByBoard: async (boardUrl) =>
      (await getTauriRepositories()).tauriReadStateRepository.getByBoard(boardUrl),
  };
  container.board = createViewerBoardService(repository);
  container.bbsMenu = createViewerBBSMenuService(repository);
  // 掲示板のSETTING.TXTから上限を調べる処理は通信するため、閲覧専用ビルドでは使わない。
  container.boardResponseLimit = { get: async () => null };
}
