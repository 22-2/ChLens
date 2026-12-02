import {
  createViewerBBSMenuService,
  createViewerBoardService,
  type ViewerBoardRepository,
} from "src/core/board/viewer-board-service";
import { describe, expect, it, vi } from "vite-plus/test";

function createRepository(overrides: Partial<ViewerBoardRepository> = {}): ViewerBoardRepository {
  return {
    listBoards: async () => [],
    listBoardThreads: async () => [],
    getReadStatesByBoard: async () => [],
    ...overrides,
  };
}

describe("閲覧専用ビルドの板一覧", () => {
  it("ログのある板を、カテゴリごとにまとめたbbsmenuの形で返す", async () => {
    const service = createViewerBBSMenuService(
      createRepository({
        listBoards: async () => [
          { boardUrl: "https://example.com/alpha/", title: "アルファ板", category: "example.com" },
          { boardUrl: "https://example.com/beta/", title: "ベータ板", category: "example.com" },
          { boardUrl: "https://example.net/gamma/", title: "ガンマ板", category: "example.net" },
        ],
      }),
    );

    const result = await service.get();

    expect(result.status).toBe("success");
    expect(result.menu).toEqual([
      {
        name: "保存ログ",
        categories: [
          {
            name: "example.com",
            boards: [
              { name: "アルファ板", url: "https://example.com/alpha/" },
              { name: "ベータ板", url: "https://example.com/beta/" },
            ],
          },
          {
            name: "example.net",
            boards: [{ name: "ガンマ板", url: "https://example.net/gamma/" }],
          },
        ],
      },
    ]);
  });

  it("通信せず保存済みの板一覧を返すgetCachedも同じ内容になる", async () => {
    const listBoards = vi.fn(async () => [
      { boardUrl: "https://example.com/alpha/", title: "アルファ板", category: "example.com" },
    ]);
    const service = createViewerBBSMenuService(createRepository({ listBoards }));

    expect(await service.getCached()).toEqual(await service.get());
  });
});

describe("閲覧専用ビルドのスレ一覧", () => {
  it("板のログをスレ一覧にし、スレ立て時刻をURLのスレIDから求める", async () => {
    const service = createViewerBoardService(
      createRepository({
        listBoardThreads: async () => [
          {
            url: "https://example.com/test/read.cgi/alpha/1700000001/?read_crx_siki=abc",
            title: "最初のスレ",
            resLength: 3,
            lastUpdated: 1_700_001_000_000,
          },
          {
            // スレIDが10桁未満のURLは、保存した時刻を使う。
            url: "https://example.com/board/5358957/?read_crx_siki=def",
            title: "短いIDのスレ",
            resLength: 1,
            lastUpdated: 1_700_002_000_000,
          },
        ],
      }),
    );

    const { threads, message } = await service.getThreads("https://example.com/alpha/");

    expect(message).toBeNull();
    expect(
      threads.map(({ title, resCount, createdAt, threadNumber }) => ({
        title,
        resCount,
        createdAt,
        threadNumber,
      })),
    ).toEqual([
      { title: "最初のスレ", resCount: 3, createdAt: 1_700_000_001_000, threadNumber: 0 },
      { title: "短いIDのスレ", resCount: 1, createdAt: 1_700_002_000_000, threadNumber: 1 },
    ]);
  });

  it("既読位置を、5chのサーバーが違っても同じスレとして結び付ける", async () => {
    const service = createViewerBoardService(
      createRepository({
        listBoardThreads: async () => [
          {
            url: "https://mevius.5ch.io/test/read.cgi/alpha/1700000001/?read_crx_siki=abc",
            title: "既読のあるスレ",
            resLength: 30,
            lastUpdated: 1_700_001_000_000,
          },
        ],
        getReadStatesByBoard: async () => [
          {
            url: "https://greta.5ch.io/test/read.cgi/alpha/1700000001/?read_crx_siki=abc",
            last: 12,
            read: 12,
            received: 30,
          },
        ],
      }),
    );

    const { threads } = await service.getThreads("https://mevius.5ch.io/alpha/");

    expect(threads[0]?.readState).toMatchObject({ last: 12, read: 12, received: 30 });
  });

  it("通信が必要な最新レス数の確認は何も返さない", async () => {
    const service = createViewerBoardService(createRepository());

    await expect(service.getCachedResCount("https://example.com/alpha/")).resolves.toBeNull();
  });
});
