// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const sources = vi.hoisted(() => ({
  search: vi.fn(),
  broadcasts: vi.fn(),
  archive: vi.fn(),
  current: vi.fn(),
}));
vi.mock("./syoboi-source", () => ({
  searchSyoboiWorks: sources.search,
  fetchSyoboiBroadcasts: sources.broadcasts,
}));
vi.mock("./edge-archive-source", () => ({
  fetchEdgeArchive: sources.archive,
  fetchEdgeCurrentThreads: sources.current,
}));
vi.mock("src/app/logger", () => ({
  createLogger: () => ({ debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }),
}));

import { prepareReplay } from "./prepare-replay";

const at = (time: string) => Date.parse(`2026-10-02T${time}:00+09:00`);
const MX = 19;
const BS11 = 128;
const AT_X = 20;
const broadcast = (channelId: number, start: string, end: string) => ({
  channelId,
  startAt: at(start),
  endAt: at(end),
  isRerun: false,
});
const WORK = { id: "1", title: "架空アニメは終わらない", shortTitle: "", isSeries: true };
const thread = (title: string, time: string) => {
  const createdAtSeconds = at(time) / 1_000;
  return {
    threadUrl: `https://example.com/test/read.cgi/example/${createdAtSeconds}/`,
    title,
    createdAtSeconds,
  };
};
const archiveOf = (threads: unknown[], failures: string[] = []) => ({
  threads,
  matchingTruncated: false,
  broadTruncated: false,
  failures,
});

describe("作品名と話数からの準備", () => {
  beforeEach(() => {
    for (const source of Object.values(sources)) source.mockReset();
    sources.search.mockResolvedValue([WORK]);
    sources.broadcasts.mockResolvedValue([
      broadcast(AT_X, "21:00", "21:30"),
      broadcast(MX, "01:00", "01:30"),
      broadcast(BS11, "01:00", "01:30"),
    ]);
    sources.archive.mockResolvedValue(archiveOf([]));
    sources.current.mockResolvedValue([]);
  });

  it("最初の放送の時刻・局と、その時間に立った実況スレをそろえる", async () => {
    sources.archive.mockResolvedValue(
      archiveOf([
        thread("架空アニメ★1", "00:55"),
        thread("架空アニメ★2", "01:12"),
        thread("別の番組", "01:05"),
      ]),
    );
    const stages: string[] = [];
    const result = await prepareReplay(
      { name: "架空アニメ", episode: 4 },
      { onStage: (stage) => stages.push(stage) },
    );
    expect(result).toMatchObject({
      status: "ready",
      replay: { work: WORK, channelId: "jk9", startAt: at("01:00"), durationSeconds: 1_800 },
    });
    expect(
      result.status === "ready" && result.replay.threads.map(({ listing }) => listing.title),
    ).toEqual(["架空アニメ★1", "架空アニメ★2"]);
    expect(stages).toEqual(["schedule", "threads"]);
    expect(sources.broadcasts).toHaveBeenCalledWith("1", 4, expect.anything());
  });

  it("スレ名に同時放送のほかの局があれば、その局を使う", async () => {
    sources.archive.mockResolvedValue(archiveOf([thread("架空アニメ BS11", "00:55")]));
    await expect(prepareReplay({ name: "架空アニメ", episode: 4 })).resolves.toMatchObject({
      replay: { channelId: "jk211" },
    });
  });

  it("入力した名前で見つからなければ、正式な題名、次の放送の順に探す", async () => {
    sources.archive.mockImplementation(async (query: string, startSeconds: number) =>
      archiveOf(
        query === WORK.title && startSeconds > at("12:00") / 1_000
          ? [thread("架空アニメは終わらない ★1", "20:58")]
          : [],
      ),
    );
    await expect(prepareReplay({ name: "架空の略称", episode: 4 })).resolves.toMatchObject({
      status: "ready",
      replay: { channelId: "jk333", startAt: at("21:00") },
    });
  });

  it("作品を決められなければ候補を返し、選んだ作品では検索を省く", async () => {
    const second = { ...WORK, id: "2", title: "架空アニメは終わらない(第2期)" };
    sources.search.mockResolvedValue([WORK, second]);
    await expect(prepareReplay({ name: "架空アニメ", episode: 4 })).resolves.toEqual({
      status: "choose-work",
      works: [WORK, second],
    });
    sources.search.mockClear();
    await prepareReplay({ name: "架空アニメ", episode: 4, work: second });
    expect(sources.search).not.toHaveBeenCalled();
    expect(sources.broadcasts).toHaveBeenLastCalledWith("2", 4, expect.anything());
  });

  it("作品、放送、スレのどれが見つからないかを伝える", async () => {
    const prepare = () => prepareReplay({ name: "架空アニメ", episode: 4 });
    await expect(prepare()).resolves.toMatchObject({
      message: expect.stringContaining("実況スレが見つかりません"),
    });
    sources.broadcasts.mockResolvedValue([]);
    await expect(prepare()).resolves.toMatchObject({
      message: expect.stringContaining("第4話の放送"),
    });
    sources.search.mockResolvedValue([]);
    await expect(prepare()).resolves.toMatchObject({
      message: expect.stringContaining("一致する作品"),
    });
  });

  it("索引を読めなかったら、スレがないとは言わず、続けて読まない", async () => {
    sources.archive.mockResolvedValue(archiveOf([], ["架空の制限中です。"]));
    await expect(prepareReplay({ name: "架空アニメ", episode: 4 })).resolves.toEqual({
      status: "not-found",
      message: "架空の制限中です。",
    });
    expect(sources.archive).toHaveBeenCalledTimes(1);
  });

  it("現行スレ一覧だけ読めずに見つからなければ、そのことも伝える", async () => {
    sources.current.mockRejectedValue(new Error("架空の通信失敗"));
    await expect(prepareReplay({ name: "架空アニメ", episode: 4 })).resolves.toMatchObject({
      status: "not-found",
      message: expect.stringMatching(
        /実況スレが見つかりません。.*現行スレ一覧を取得できませんでした。$/,
      ),
    });
  });

  it("中止したら、その理由で失敗する", async () => {
    const controller = new AbortController();
    sources.archive.mockImplementation(async () => {
      controller.abort(new Error("架空の中止"));
      return archiveOf([]);
    });
    await expect(
      prepareReplay({ name: "架空アニメ", episode: 4 }, { signal: controller.signal }),
    ).rejects.toThrow("架空の中止");
  });
});
