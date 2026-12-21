import { isImportedThreadUrl } from "src/view/browser/utils/imported-thread";
import {
  getSikiThreadRecordKey,
  importSikiFolder,
  scanSikiFolder,
  type SikiFolderFile,
  type SikiFolderImportDeps,
} from "src/view/browser/utils/siki-folder-import";
import { describe, expect, it } from "vite-plus/test";

function textFile(path: string, text: string, lastModified = 1_000): SikiFolderFile {
  return { path, size: text.length, lastModified, text: async () => text };
}

interface ThreadFileOptions {
  location?: string;
  responseCount?: number;
  lastModified?: number;
  fetchtime?: number;
}

function threadFile(path: string, options: ThreadFileOptions = {}): SikiFolderFile {
  const { location, responseCount = 1, lastModified, fetchtime } = options;
  const body = JSON.stringify({
    location: location ?? "https://mevius.5ch.io/test/read.cgi/bookall/100/",
    title: "テストスレ",
    fetchtime,
    thread_array: Array.from({ length: responseCount }, (_, index) => ({
      body: `本文${index + 1}`,
      num: index + 1,
    })),
  });
  return textFile(path, body, lastModified);
}

function readDbFile(path: string, ...records: Array<Record<string, unknown>>): SikiFolderFile {
  return textFile(path, records.map((record) => JSON.stringify(record)).join("\n"));
}

type SavedLog = Parameters<SikiFolderImportDeps["saveLog"]>[0];

/** ログDBと既読DBの代わりに、メモリへ保存する依存を作る。 */
function createDeps() {
  const logs = new Map<string, SavedLog>();
  const readStates = new Map<string, Parameters<SikiFolderImportDeps["setReadState"]>[0]>();
  const deps: SikiFolderImportDeps = {
    listLogs: async () =>
      [...logs.values()].map((log) => ({
        url: log.key,
        threadUrl: log.threadUrl,
        title: log.title,
        boardUrl: log.boardUrl,
        boardTitle: "",
        resLength: log.responses.length,
        datSize: null,
        lastUpdated: log.lastUpdated ?? 0,
        isHttps: true,
      })),
    saveLog: async (log) => {
      logs.set(log.key, log);
    },
    getReadState: async (url) => readStates.get(url),
    setReadState: async (readState) => {
      readStates.set(readState.url, readState);
    },
  };
  return { deps, logs, readStates };
}

describe("Siki logフォルダのスキャン", () => {
  it("スレッドログ・read.db・その他に分け、同じスレの版違いを束ねる", () => {
    const scan = scanSikiFolder([
      threadFile("log/5ch.net/bookall/100.json"),
      threadFile("-log/5ch.net/bookall/100.json"),
      threadFile("log/5ch.net/bookall/200.json"),
      readDbFile("log/5ch.net/bookall/read.db"),
      textFile("log/5ch.net/bookall/subject.json", "{}"),
      textFile("log/5ch.net/bookall/past.json", "[]"),
      textFile("log/bbsmenu.db", ""),
    ]);

    expect([...scan.threadGroups.keys()]).toEqual(["5ch.net/bookall/100", "5ch.net/bookall/200"]);
    expect(scan.threadGroups.get("5ch.net/bookall/100")).toHaveLength(2);
    expect(scan.readDbFiles.map(({ hostDir, board }) => `${hostDir}/${board}`)).toEqual([
      "5ch.net/bookall",
    ]);
    expect(scan.subjectFiles.size).toBe(1);
    expect(scan.ignoredCount).toBe(2);
  });

  it("階層が足りない場所の数字JSONはスレッドログとして扱わない", () => {
    const scan = scanSikiFolder([threadFile("log/100.json"), threadFile("100.json")]);

    expect(scan.threadGroups.size).toBe(0);
    expect(scan.ignoredCount).toBe(2);
  });
});

describe("スレの同一判定キー", () => {
  it("5chのサーバーが違っても同じキーになる", () => {
    expect(getSikiThreadRecordKey("https://egg.5ch.net/test/read.cgi/software/1/")).toBe(
      getSikiThreadRecordKey("https://mevius.5ch.io/test/read.cgi/software/1/"),
    );
  });

  it("対応外の掲示板はホストとパスで判定する", () => {
    expect(getSikiThreadRecordKey("https://bbs.example.com/board/5358957/")).toBe(
      "bbs.example.com/board/5358957/",
    );
  });
});

describe("Siki logフォルダの取り込み", () => {
  it("取り込みログとして保存し、取得時刻を一覧の並び順に使う", async () => {
    const { deps, logs } = createDeps();

    const result = await importSikiFolder(
      [threadFile("log/5ch.net/bookall/100.json", { fetchtime: 5_000, responseCount: 3 })],
      { deps },
    );

    expect(result).toMatchObject({ savedCount: 1, keptExistingCount: 0, unreadableCount: 0 });
    const [saved] = [...logs.values()];
    expect(saved).toMatchObject({ title: "テストスレ", lastUpdated: 5_000 });
    expect(saved?.responses).toHaveLength(3);
    expect(isImportedThreadUrl(saved?.key ?? "")).toBe(true);
    expect(saved?.threadUrl).toBe(saved?.key);
  });

  it("同じスレの版違いは、レスが一番多い版だけを保存する", async () => {
    const { deps, logs } = createDeps();

    const result = await importSikiFolder(
      [
        threadFile("log/5ch.net/bookall/100.json", { responseCount: 2 }),
        threadFile("-log/5ch.net/bookall/100.json", { responseCount: 9 }),
      ],
      { deps },
    );

    expect(result.savedCount).toBe(1);
    expect([...logs.values()].map((log) => log.responses.length)).toEqual([9]);
  });

  it("別のフォルダを続けて取り込んでも、レスの少ない版では上書きしない", async () => {
    const { deps, logs } = createDeps();
    await importSikiFolder([threadFile("log/5ch.net/bookall/100.json", { responseCount: 9 })], {
      deps,
    });

    const result = await importSikiFolder(
      [threadFile("log/5ch.net/bookall/100.json", { responseCount: 2 })],
      { deps },
    );

    expect(result).toMatchObject({ savedCount: 0, keptExistingCount: 1 });
    expect(logs.size).toBe(1);
    expect([...logs.values()][0]?.responses).toHaveLength(9);
  });

  it("別のフォルダの版がレスが多ければ、同じ保存キーへ上書きして一覧に重複させない", async () => {
    const { deps, logs } = createDeps();
    await importSikiFolder([threadFile("log/5ch.net/bookall/100.json", { responseCount: 2 })], {
      deps,
    });
    const [firstKey] = [...logs.keys()];

    // サーバーのホストが違う版でも、同じスレとして同じキーを使う。
    const result = await importSikiFolder(
      [
        threadFile("log/5ch.net/bookall/100.json", {
          responseCount: 9,
          location: "https://egg.5ch.net/test/read.cgi/bookall/100/",
        }),
      ],
      { deps },
    );

    expect(result.savedCount).toBe(1);
    expect([...logs.keys()]).toEqual([firstKey]);
    expect([...logs.values()][0]?.responses).toHaveLength(9);
  });

  it("最大の版が取得失敗の記録だけなら、次の版を取り込む", async () => {
    const { deps, logs } = createDeps();
    const errorStub = textFile(
      "log/5ch.net/bookall/100.json",
      JSON.stringify({ error_html: "x".repeat(500), status: 404 }),
    );

    const result = await importSikiFolder(
      [errorStub, threadFile("-log/5ch.net/bookall/100.json", { responseCount: 1 })],
      { deps },
    );

    expect(result).toMatchObject({ savedCount: 1, unreadableCount: 0 });
    expect(logs.size).toBe(1);
    // 読めなかった版は、失敗ではなく読み取れなかったファイルとして記録に残す。
    expect(result.failures).toEqual([]);
    expect(result.unreadableFiles.map(({ path }) => path)).toEqual([
      "log/5ch.net/bookall/100.json",
    ]);
  });

  it("どの版も読めないスレは、取り込めなかった数に数える", async () => {
    const { deps, logs } = createDeps();

    const result = await importSikiFolder(
      [textFile("log/5ch.net/bookall/100.json", JSON.stringify({ status: 404 }))],
      { deps },
    );

    expect(result).toMatchObject({ savedCount: 0, unreadableCount: 1 });
    expect(logs.size).toBe(0);
  });

  it("壊れたJSONは、ほかのスレを妨げずに失敗として記録する", async () => {
    const { deps, logs } = createDeps();

    const result = await importSikiFolder(
      [
        textFile("log/5ch.net/bookall/100.json", "{壊れた"),
        threadFile("log/5ch.net/bookall/200.json", {
          location: "https://mevius.5ch.io/test/read.cgi/bookall/200/",
        }),
      ],
      { deps },
    );

    expect(result).toMatchObject({ savedCount: 1, unreadableCount: 1 });
    expect(result.failures.map(({ path }) => path)).toEqual(["log/5ch.net/bookall/100.json"]);
    expect(logs.size).toBe(1);
  });

  it("アプリが対応していない掲示板のログも取り込む", async () => {
    const { deps, logs } = createDeps();

    const result = await importSikiFolder(
      [
        threadFile("log/animanch.com/23/5358957.json", {
          location: "https://bbs.example.com/board/5358957/",
        }),
      ],
      { deps },
    );

    expect(result.savedCount).toBe(1);
    expect([...logs.values()][0]?.boardUrl).toBe("https://bbs.example.com/board/");
  });

  it("取り込んだ板を板名つきで返し、同じ板のスレは最初の板URLへ揃える", async () => {
    const { deps, logs } = createDeps();

    const result = await importSikiFolder(
      [
        textFile("log/5ch.net/bookall/subject.json", JSON.stringify({ title: "文芸サロン" })),
        threadFile("log/5ch.net/bookall/100.json"),
        // サーバーのホストが違うスレも、同じ板として最初に見た板URLへ並べる。
        threadFile("log/5ch.net/bookall/200.json", {
          location: "https://egg.5ch.io/test/read.cgi/bookall/200/",
        }),
      ],
      { deps },
    );

    expect(result.boards).toEqual([
      {
        boardKey: "5ch.net/bookall",
        hostDir: "5ch.net",
        boardUrl: "https://mevius.5ch.io/bookall/",
        title: "文芸サロン",
      },
    ]);
    expect([...logs.values()].map((log) => log.boardUrl)).toEqual([
      "https://mevius.5ch.io/bookall/",
      "https://mevius.5ch.io/bookall/",
    ]);
    expect([...logs.values()].every((log) => log.boardTitle === "文芸サロン")).toBe(true);
  });

  it("subject.jsonが無い板は、板のフォルダ名を板名にする", async () => {
    const { deps } = createDeps();

    const result = await importSikiFolder([threadFile("log/5ch.net/bookall/100.json")], { deps });

    expect(result.boards.map(({ title }) => title)).toEqual(["bookall"]);
  });

  it("read.dbの既読位置を、取り込んだログへ引き継ぐ", async () => {
    const { deps, logs, readStates } = createDeps();

    const result = await importSikiFolder(
      [
        threadFile("log/5ch.net/bookall/100.json", { responseCount: 30 }),
        readDbFile("log/5ch.net/bookall/read.db", { _id: "a", k: "100", l: 7_000, cr: 12 }),
        // ログを取り込んでいないスレの既読は、開けないので引き継がない。
        readDbFile("log/5ch.net/bookall/read.db", { _id: "b", k: "999", l: 7_000, cr: 4 }),
      ],
      { deps },
    );

    const [key] = [...logs.keys()];
    expect(result.readStateCount).toBe(1);
    expect(readStates.get(key ?? "")).toEqual({
      url: key,
      last: 12,
      read: 12,
      received: 30,
      offset: null,
      date: 7_000,
    });
  });

  it("より先まで読んだ既読位置が保存済みなら、read.dbの位置で戻さない", async () => {
    const { deps, logs, readStates } = createDeps();
    const files = [
      threadFile("log/5ch.net/bookall/100.json", { responseCount: 30 }),
      readDbFile("log/5ch.net/bookall/read.db", { _id: "a", k: "100", l: 7_000, cr: 25 }),
    ];
    await importSikiFolder(files, { deps });
    const [key] = [...logs.keys()];

    await importSikiFolder(
      [
        threadFile("log/5ch.net/bookall/100.json", { responseCount: 30 }),
        readDbFile("log/5ch.net/bookall/read.db", { _id: "a", k: "100", l: 9_000, cr: 5 }),
      ],
      { deps },
    );

    expect(readStates.get(key ?? "")?.last).toBe(25);
  });

  it("中断されたら、残りのスレを取り込まずに途中までの結果を返す", async () => {
    const { deps, logs } = createDeps();
    const controller = new AbortController();

    const result = await importSikiFolder(
      [
        threadFile("log/5ch.net/bookall/100.json"),
        threadFile("log/5ch.net/bookall/200.json", {
          location: "https://mevius.5ch.io/test/read.cgi/bookall/200/",
        }),
      ],
      {
        deps,
        signal: controller.signal,
        onProgress: () => controller.abort(),
      },
    );

    expect(result.aborted).toBe(true);
    expect(logs.size).toBe(1);
  });
});
