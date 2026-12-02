import { normalizeReadStateUrl, type ParsedBBSMenu } from "packages/chlib/src/index";
import type { IBBSMenuResult } from "src/core/ports/bbs-menu";
import type { IBoardResult } from "src/core/ports/board";
import type { IReadState } from "src/core/ports/read-state";
import type { IBBSMenuService, IBoardService } from "src/core/ports/services";
import type { IThread } from "src/core/ports/thread";

/**
 * 閲覧専用ビルドの板一覧とスレ一覧。
 * 同梱したログDBにある板だけを板一覧に出し、板を開くとその板のログをスレ一覧として返す。
 * 変更理由: 閲覧専用ビルドは掲示板へ通信しないため、通常の板一覧（bbsmenu）と
 * スレ一覧（subject.txt）の取得を、同梱ログの読み出しへ差し替える。
 */

/** 板一覧の1行。viewer_boards テーブルの行に対応する。 */
export interface ViewerBoardRecord {
  boardUrl: string;
  title: string;
  /** 板一覧の見出し（Sikiのホスト名のフォルダ）。 */
  category: string;
}

/** 板のスレ一覧の1行。ログ（kind=thread）の行に対応する。 */
export interface ViewerThreadRecord {
  url: string;
  title: string;
  resLength: number;
  lastUpdated: number;
}

/** ログDBの読み出し口。本体はTauriのSQLiteで、テストでは差し替える。 */
export interface ViewerBoardRepository {
  listBoards(): Promise<ViewerBoardRecord[]>;
  listBoardThreads(boardUrl: string): Promise<ViewerThreadRecord[]>;
  getReadStatesByBoard(boardUrl: string): Promise<IReadState[]>;
}

const MENU_NAME = "保存ログ";

/** 板一覧を、カテゴリごとにまとめたbbsmenuの形へ並べる。 */
function toMenu(boards: readonly ViewerBoardRecord[]): ParsedBBSMenu[] {
  const categories = new Map<string, ParsedBBSMenu["categories"][number]>();
  for (const board of boards) {
    let category = categories.get(board.category);
    if (!category) {
      category = { name: board.category, boards: [] };
      categories.set(board.category, category);
    }
    category.boards.push({ name: board.title, url: board.boardUrl });
  }
  return [{ name: MENU_NAME, categories: [...categories.values()] }];
}

export function createViewerBBSMenuService(repository: ViewerBoardRepository): IBBSMenuService {
  const load = async (): Promise<IBBSMenuResult> => {
    const boards = await repository.listBoards();
    return { status: "success", menu: toMenu(boards) };
  };
  return {
    get: () => load(),
    getCached: () => load(),
    // 閲覧専用ビルドでは板一覧が変わらないので、通知する相手はいない。
    onChange: { add: () => undefined, remove: () => undefined },
  };
}

/** スレのURLから、スレ立て時刻（ミリ秒）を推定する。分からなければ保存時刻を使う。 */
function getCreatedAt(url: string, fallback: number): number {
  const { pathname } = new URL(url);
  const threadKey = /(\d{9,10})(?:\/|\.[a-z]+)?$/.exec(pathname)?.[1];
  return threadKey ? Number(threadKey) * 1000 : fallback;
}

export function createViewerBoardService(repository: ViewerBoardRepository): IBoardService {
  return {
    async getThreads(boardUrl: string): Promise<IBoardResult> {
      const [threads, readStates] = await Promise.all([
        repository.listBoardThreads(boardUrl),
        repository.getReadStatesByBoard(boardUrl),
      ]);
      // 変更理由: 板のログには、5chのサーバーが移る前後の別ホストのスレが混ざる。
      // 板のホストだけを見る通常の照合では結び付かないため、既読の保存キーと同じ正規化で突き合わせる。
      const readStateByThread = new Map<string, IReadState>();
      for (const readState of readStates) {
        readStateByThread.set(normalizeReadStateUrl(readState.url), readState);
      }

      const items = threads.map((thread, index): IThread => ({
        url: thread.url,
        title: thread.title,
        resCount: thread.resLength,
        createdAt: getCreatedAt(thread.url, thread.lastUpdated),
        readState: readStateByThread.get(normalizeReadStateUrl(thread.url)),
        threadNumber: index,
      }));
      return { threads: items, message: null };
    },

    // 通信で最新のレス数を確かめる機能なので、閲覧専用ビルドでは何も返さない。
    getCachedResCount: async () => null,
  };
}
