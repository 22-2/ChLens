import { container } from "src/service-container/index";
import type { IThreadLogService } from "src/service-container/interfaces";
import { getImportedThread, isImportedThreadUrl } from "src/view/browser/utils/imported-thread";
import { localDatImportFormat } from "src/view/browser/utils/local-dat";
import {
  importLogFiles,
  loadImportedThread,
  type LogImportFile,
  type LogImportFormat,
} from "src/view/browser/utils/log-import";
import { sikiLogImportFormat } from "src/view/browser/utils/siki-log";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const saveImportedLogMock = vi.fn();
const getImportedLogMock = vi.fn();

function createTextFile(name: string, text: string): LogImportFile {
  return {
    name,
    text: async () => text,
    // datはShift_JISとして読まれるため、テストデータはどちらの文字コードでも同じ並びになるASCIIにする。
    arrayBuffer: async () => new TextEncoder().encode(text).buffer as ArrayBuffer,
  };
}

function createSikiFile(name: string, threadNumber: number, body: string): LogImportFile {
  return createTextFile(
    name,
    JSON.stringify({
      location: `https://example.com/test/read.cgi/board/${threadNumber}/`,
      title: `スレ${threadNumber}`,
      thread_array: [{ body, num: 1 }],
    }),
  );
}

describe("ログファイルの取り込み", () => {
  beforeEach(() => {
    saveImportedLogMock.mockReset();
    saveImportedLogMock.mockResolvedValue(undefined);
    getImportedLogMock.mockReset();
    container.threadLog = {
      saveImportedLog: saveImportedLogMock,
      getImportedLog: getImportedLogMock,
    } as unknown as IThreadLogService;
  });

  it("複数のSikiログを選択順に取り込み、それぞれログへ保存する", async () => {
    const { imported, failures, saveFailures } = await importLogFiles(sikiLogImportFormat, [
      createSikiFile("a.json", 100, "一つ目"),
      createSikiFile("b.json", 200, "二つ目"),
    ]);

    expect(imported.map(({ title }) => title)).toEqual(["スレ100", "スレ200"]);
    expect(failures).toEqual([]);
    expect(saveFailures).toEqual([]);
    expect(saveImportedLogMock).toHaveBeenCalledTimes(2);
    // 保存キーは開くページのURLと同じにして、ログ一覧から開いたときに本文を探せるようにする。
    expect(saveImportedLogMock).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        key: imported[0]?.page.threadUrl,
        threadUrl: imported[0]?.page.threadUrl,
        title: "スレ100",
        boardUrl: expect.stringContaining("/board/"),
      }),
    );
    expect(isImportedThreadUrl(imported[0]?.page.threadUrl ?? "")).toBe(true);
    expect(getImportedThread(imported[0]?.page.threadUrl ?? "")?.responses[0]?.message).toBe(
      "一つ目",
    );
  });

  it("datも同じ処理で取り込み、壊れたファイルがあっても残りを保存する", async () => {
    const { imported, failures } = await importLogFiles(localDatImportFormat, [
      createTextFile("1.dat", "name<>sage<>2026/10/17 12:00:00.00 ID:x<>body<>first"),
      createTextFile("broken.dat", ""),
      createTextFile("3.dat", "name<>sage<>2026/10/17 12:00:00.00 ID:y<>body<>third"),
    ]);

    expect(imported.map(({ title }) => title)).toEqual(["first", "third"]);
    expect(failures.map(({ fileName }) => fileName)).toEqual(["broken.dat"]);
    expect(saveImportedLogMock).toHaveBeenCalledTimes(2);
    // 板を持たないdatは、板URLを空にして保存する。
    expect(saveImportedLogMock).toHaveBeenCalledWith(expect.objectContaining({ boardUrl: "" }));
  });

  it("同じファイルは同じURLで取り込み直し、別の内容は別のURLにする", async () => {
    const [first, again, other] = (
      await importLogFiles(sikiLogImportFormat, [
        createSikiFile("a.json", 100, "本文"),
        createSikiFile("a.json", 100, "本文"),
        createSikiFile("a.json", 100, "別の本文"),
      ])
    ).imported;

    expect(again?.page.threadUrl).toBe(first?.page.threadUrl);
    expect(other?.page.threadUrl).not.toBe(first?.page.threadUrl);
  });

  it("ログへの保存に失敗しても本文は開ける状態にして、失敗を返す", async () => {
    saveImportedLogMock.mockRejectedValue(new Error("保存先エラー"));

    const { imported, saveFailures } = await importLogFiles(sikiLogImportFormat, [
      createSikiFile("a.json", 100, "本文"),
    ]);

    expect(imported).toHaveLength(1);
    expect(saveFailures.map(({ fileName }) => fileName)).toEqual(["a.json"]);
    expect(getImportedThread(imported[0]?.page.threadUrl ?? "")).not.toBeNull();
  });

  it("形式が違っても同じ取り込み口を通る", async () => {
    const format: LogImportFormat = {
      label: "テスト形式",
      accept: ".txt",
      queryKey: "read_crx_dat",
      parseFile: async () => ({
        title: "独自形式",
        threadUrl: "https://example.com/test/read.cgi/board/1/",
        responses: [{ num: 1, name: "名無し", mail: "", date: "", message: "本文", other: "" }],
      }),
    };

    const { imported } = await importLogFiles(format, [createTextFile("x.txt", "")]);

    expect(imported[0]?.title).toBe("独自形式");
    expect(saveImportedLogMock).toHaveBeenCalledOnce();
  });
});

describe("取り込み済みログの読み戻し", () => {
  beforeEach(() => {
    getImportedLogMock.mockReset();
    container.threadLog = {
      saveImportedLog: saveImportedLogMock,
      getImportedLog: getImportedLogMock,
    } as unknown as IThreadLogService;
  });

  it("メモリに本文がなければログDBから読み戻し、次回以降はメモリを使う", async () => {
    const threadUrl = "https://example.com/test/read.cgi/board/9/?read_crx_siki=restored";
    getImportedLogMock.mockResolvedValue({
      title: "復元スレ",
      responses: [{ num: 1, name: "名無し", mail: "", date: "", message: "復元本文", other: "" }],
    });

    const first = await loadImportedThread(threadUrl);
    const second = await loadImportedThread(threadUrl);

    expect(first?.title).toBe("復元スレ");
    expect(second?.responses[0]?.message).toBe("復元本文");
    expect(getImportedLogMock).toHaveBeenCalledTimes(1);
  });

  it("ログDBにもなければ null を返し、通信先のないURLへ誤って取りに行かない", async () => {
    getImportedLogMock.mockResolvedValue(null);

    await expect(
      loadImportedThread("https://example.com/test/read.cgi/board/9/?read_crx_siki=missing"),
    ).resolves.toBeNull();
  });

  it("取り込みログではないURLはログDBを見ない", async () => {
    await expect(
      loadImportedThread("https://example.com/test/read.cgi/board/9/"),
    ).resolves.toBeNull();
    expect(getImportedLogMock).not.toHaveBeenCalled();
  });
});
