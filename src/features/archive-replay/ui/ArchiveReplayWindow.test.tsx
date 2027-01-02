import "@testing-library/jest-dom/vitest";

import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { CommentOverlayWindowPlatform } from "src/features/comment-overlay/platform";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { createRequestPacer } from "../browser/request-pacer";
import { type ArchiveReplaySeekRequest, MemoryArchiveReplayOverlayEventBus } from "../platform";
import { ArchiveReplayWindow } from "./ArchiveReplayWindow";

const getThreadMock = vi.hoisted(() => vi.fn());
const mainThreadSyncPublisher = vi.hoisted(() => vi.fn<() => Promise<void>>());
const loadCmEpisodesMock = vi.hoisted(() => vi.fn());
const preparationSources = vi.hoisted(() => ({
  works: vi.fn(),
  broadcasts: vi.fn(),
  archive: vi.fn(),
  current: vi.fn(),
  markers: vi.fn(),
}));
const openReplayWindowMock = vi.hoisted(() => vi.fn<() => Promise<void>>());

// 窓の表示はTauriの窓に依存するため、表示の要求だけを確認する。
vi.mock("../platform", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../platform")>()),
  openArchiveReplayWindow: openReplayWindowMock,
}));

vi.mock("src/features/archive-replay/browser/edge-archive-source", () => ({
  fetchEdgeArchive: preparationSources.archive,
  fetchEdgeCurrentThreads: preparationSources.current,
}));
vi.mock("src/features/archive-replay/browser/syoboi-source", () => ({
  searchSyoboiWorks: preparationSources.works,
  fetchSyoboiBroadcasts: preparationSources.broadcasts,
}));
vi.mock("src/features/archive-replay/browser/jikkyo-marker-source", () => ({
  loadJikkyoMarkerLog: preparationSources.markers,
}));

// jsdomにはIndexedDBがないため、確認済みの回の保存先だけを差し替える。
vi.mock("src/features/archive-replay/browser/cm-episode-store", () => ({
  loadCmEpisodes: loadCmEpisodesMock,
  saveCmEpisode: vi.fn(),
  deleteCmEpisode: vi.fn(),
}));

vi.mock("src/service-container", () => ({
  container: {
    config: {
      get: vi.fn(() => "dark"),
      ready: vi.fn((callback: () => void) => callback()),
    },
    message: {
      on: vi.fn(),
      off: vi.fn(),
    },
    thread: {
      getThread: getThreadMock,
    },
  },
}));

afterEach(() => {
  cleanup();
  delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
  vi.restoreAllMocks();
});

describe("過去実況再生ウィンドウ", () => {
  beforeEach(() => {
    Object.defineProperty(window, "__TAURI_INTERNALS__", {
      configurable: true,
      value: {},
    });
    getThreadMock.mockReset();
    loadCmEpisodesMock.mockReset();
    loadCmEpisodesMock.mockResolvedValue([]);
    openReplayWindowMock.mockReset();
    openReplayWindowMock.mockResolvedValue(undefined);
    mainThreadSyncPublisher.mockReset();
    mainThreadSyncPublisher.mockResolvedValue(undefined);
    getThreadMock.mockResolvedValue({
      url: "https://example.com/thread-a/",
      title: "架空の実況",
      res: [
        {
          num: 1,
          name: "名無し",
          mail: "",
          date: "2026/09/16(水) 23:30:00",
          message: "開始",
        },
        {
          num: 2,
          name: "名無し",
          mail: "",
          date: "2026/09/16(水) 23:30:10",
          message: "途中",
        },
      ],
    });
  });

  it("番組名と話数から、作品を選び、スレの読み込みと目印まで続けて準備する", async () => {
    const startAt = Date.parse("2026-09-16T23:30:00+09:00");
    const work = (id: string, title: string) => ({ id, title, shortTitle: "", isSeries: true });
    const threadOf = (seconds: number, title: string) => ({
      threadUrl: `https://example.com/test/read.cgi/example/${startAt / 1_000 + seconds}/`,
      title,
      createdAtSeconds: startAt / 1_000 + seconds,
    });
    preparationSources.works.mockResolvedValue([
      work("1", "架空の実況"),
      work("2", "架空の実況(第2期)"),
    ]);
    preparationSources.broadcasts.mockResolvedValue([
      { channelId: 3, startAt, endAt: startAt + 1_800_000, isRerun: false },
    ]);
    preparationSources.archive.mockResolvedValue({
      threads: [threadOf(-120, "架空の実況★1"), threadOf(600, "架空の実況★2")],
      matchingTruncated: false,
      broadTruncated: false,
      failures: [],
    });
    preparationSources.current.mockResolvedValue([]);
    preparationSources.markers.mockResolvedValue({
      commentCount: 10,
      posts: [0, 1].map((person) => ({ symbol: "B", at: startAt + 770_000 + person, person })),
    });
    render(
      <ArchiveReplayWindow
        threadPacer={createRequestPacer(0)}
        archiveReplayEventBus={new MemoryArchiveReplayOverlayEventBus()}
        mainThreadSyncPublisher={mainThreadSyncPublisher}
        overlayPlatform={
          {
            show: vi.fn(async () => {}),
            hide: vi.fn(async () => {}),
          } as unknown as CommentOverlayWindowPlatform
        }
        seekRequestSubscriber={async () => () => {}}
      />,
    );
    const prepare = screen.getByRole("button", { name: "準備する" });
    expect(prepare).toBeDisabled();
    fireEvent.change(screen.getByLabelText("番組名（スレ名に使う略称でも可）"), {
      target: { value: "架空" },
    });
    fireEvent.change(screen.getByLabelText("話数"), { target: { value: "5" } });
    fireEvent.click(prepare);
    fireEvent.click(await screen.findByRole("button", { name: "架空の実況" }));

    expect(await screen.findByRole("button", { name: "Bパートへ 12:50" })).toBeInTheDocument();
    expect(
      screen.getByText(/「架空の実況」第5話（フジテレビ 2026\/09\/16 23:30）の実況スレを2件/),
    ).toBeInTheDocument();
    expect(preparationSources.markers).toHaveBeenCalledWith("jk8", startAt, startAt + 1_800_000);
    expect(screen.getByLabelText("放送開始日時")).toHaveValue("2026-09-16T23:30");

    // 関係のないスレを消して読み込み直しても、局を選び直さずに目印が出る。
    const urls = screen.getByLabelText<HTMLTextAreaElement>("実況スレッドURL");
    fireEvent.change(urls, { target: { value: urls.value.split("\n")[0] } });
    fireEvent.click(screen.getByRole("button", { name: "スレ一覧を読み込む" }));
    await waitFor(() => expect(preparationSources.markers).toHaveBeenCalledTimes(2));
    expect(await screen.findByRole("button", { name: "Bパートへ 12:50" })).toBeInTheDocument();
    expect(screen.queryByText(/^スレ2:/)).not.toBeInTheDocument();
  });

  it("準備できない理由を示し、途中でやめられる", async () => {
    render(
      <ArchiveReplayWindow
        threadPacer={createRequestPacer(0)}
        archiveReplayEventBus={new MemoryArchiveReplayOverlayEventBus()}
        overlayPlatform={
          {
            show: vi.fn(async () => {}),
            hide: vi.fn(async () => {}),
          } as unknown as CommentOverlayWindowPlatform
        }
        seekRequestSubscriber={async () => () => {}}
      />,
    );
    fireEvent.change(screen.getByLabelText("番組名（スレ名に使う略称でも可）"), {
      target: { value: "架空" },
    });
    fireEvent.change(screen.getByLabelText("話数"), { target: { value: "5" } });
    preparationSources.works.mockRejectedValueOnce(new Error("架空の通信失敗"));
    fireEvent.click(screen.getByRole("button", { name: "準備する" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("架空の通信失敗");

    preparationSources.works.mockReturnValueOnce(new Promise(() => {}));
    fireEvent.click(screen.getByRole("button", { name: "準備する" }));
    expect(await screen.findByText("放送日時と局を調べています")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "準備をやめる" }));
    expect(screen.queryByText("放送日時と局を調べています")).not.toBeInTheDocument();
    expect(getThreadMock).not.toHaveBeenCalled();
  });

  it("スレ間の空白から範囲を指定して準備画面を開く", async () => {
    getThreadMock.mockImplementation(async (threadUrl: string) => ({
      url: threadUrl,
      title: "架空の実況",
      res: [
        {
          num: 1,
          name: "名無し",
          mail: "",
          date: threadUrl.includes("thread-b")
            ? "2026/09/16(水) 23:40:00"
            : "2026/09/16(水) 23:30:00",
          message: "投稿",
        },
      ],
    }));
    render(
      <ArchiveReplayWindow
        threadPacer={createRequestPacer(0)}
        archiveReplayEventBus={new MemoryArchiveReplayOverlayEventBus()}
        overlayPlatform={
          {
            show: vi.fn(async () => {}),
            hide: vi.fn(async () => {}),
          } as unknown as CommentOverlayWindowPlatform
        }
        seekRequestSubscriber={async () => () => {}}
      />,
    );
    fireEvent.change(screen.getByLabelText("実況スレッドURL"), {
      target: { value: "https://example.com/thread-a/\nhttps://example.com/thread-b/" },
    });
    fireEvent.click(screen.getByRole("button", { name: "スレ一覧を読み込む" }));
    fireEvent.click(await screen.findByRole("button", { name: "候補を探し直す" }));
    expect(screen.getByLabelText("開始日時（日本時間）")).toHaveValue("2026-09-16T23:30");
    expect(screen.getByLabelText("終了日時（日本時間）")).toHaveValue("2026-09-16T23:40");
  });

  it("記録済みの回が2回ある作品のスレを読み込むと、改善版の推定に辞書を使う", async () => {
    const recorded = (startAt: number) => ({
      id: `架空の実況:${startAt}`,
      seriesName: "架空の実況",
      startAt,
      durationSeconds: 1_800,
      segments: [{ startSeconds: 695, endSeconds: 760 }],
      bursts: [
        {
          phraseKey: "架空の広告",
          startSeconds: 690,
          firstSeconds: 700,
          cues: [],
          before60: 0,
          after60: 3,
        },
      ],
    });
    loadCmEpisodesMock.mockResolvedValue([
      recorded(Date.UTC(2026, 8, 2, 14, 30)),
      recorded(Date.UTC(2026, 8, 9, 14, 30)),
    ]);
    const post = (num: number, date: string, message: string) => ({
      num,
      name: "名無し",
      mail: "",
      date,
      message,
    });
    getThreadMock.mockResolvedValue({
      title: "架空の実況 #3",
      res: [
        post(1, "2026/09/16(水) 23:30:00", "開始"),
        post(2, "2026/09/16(水) 23:35:05", "架空の広告"),
        post(3, "2026/09/16(水) 23:36:00", "CM明け"),
      ],
    });
    render(
      <ArchiveReplayWindow
        threadPacer={createRequestPacer(0)}
        archiveReplayEventBus={new MemoryArchiveReplayOverlayEventBus()}
        mainThreadSyncPublisher={mainThreadSyncPublisher}
        overlayPlatform={
          {
            show: vi.fn(async () => {}),
            hide: vi.fn(async () => {}),
          } as unknown as CommentOverlayWindowPlatform
        }
        seekRequestSubscriber={async () => () => {}}
      />,
    );
    fireEvent.change(screen.getByLabelText("実況スレッドURL"), {
      target: { value: "https://example.com/thread-a/" },
    });
    fireEvent.click(screen.getByRole("button", { name: "スレ一覧を読み込む" }));
    expect(await screen.findByLabelText("作品名")).toHaveValue("架空の実況");
    expect(screen.getByText("作品の辞書（未使用）")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("推定方式"), { target: { value: "evidence" } });
    expect(await screen.findByText("作品の辞書（確認済み2回を使用中）")).toBeInTheDocument();
    expect(await screen.findByText("過去回で広告と確認した文")).toBeInTheDocument();

    // 作品名を消すと、同じ回を辞書なしの推定と見比べられる。
    fireEvent.change(screen.getByLabelText("作品名"), { target: { value: "" } });
    expect(await screen.findByText("作品の辞書（未使用）")).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.queryByText("過去回で広告と確認した文")).not.toBeInTheDocument(),
    );
  });

  it("CM候補は操作するまで飛ばさず、承認後の再進入では自動で飛ばして戻せる", async () => {
    getThreadMock.mockResolvedValue({
      title: "架空の実況",
      res: [
        { num: 1, name: "名無し", mail: "", date: "2026/09/16(水) 23:30:00", message: "開始" },
        { num: 2, name: "名無し", mail: "", date: "2026/09/16(水) 23:30:40", message: "CM" },
        { num: 3, name: "名無し", mail: "", date: "2026/09/16(水) 23:31:30", message: "CM明け" },
      ],
    });
    render(
      <ArchiveReplayWindow
        threadPacer={createRequestPacer(0)}
        archiveReplayEventBus={new MemoryArchiveReplayOverlayEventBus()}
        mainThreadSyncPublisher={mainThreadSyncPublisher}
        overlayPlatform={
          {
            show: vi.fn(async () => {}),
            hide: vi.fn(async () => {}),
          } as unknown as CommentOverlayWindowPlatform
        }
        seekRequestSubscriber={async () => () => {}}
      />,
    );
    fireEvent.change(screen.getByLabelText("実況スレッドURL"), {
      target: { value: "https://example.com/thread-a/" },
    });
    fireEvent.click(screen.getByRole("button", { name: "スレ一覧を読み込む" }));
    await screen.findByText("スレ1: 架空の実況");
    const slider = screen.getByRole("slider", { name: "過去実況の再生位置" });
    fireEvent.change(slider, { target: { value: "30" } });
    expect(await screen.findByRole("button", { name: "CMをスキップ" })).toBeInTheDocument();
    expect(slider).toHaveValue("30");
    fireEvent.click(screen.getByRole("button", { name: "CMをスキップ" }));
    expect(slider).toHaveValue("85");
    fireEvent.change(slider, { target: { value: "30" } });
    await waitFor(() => expect(slider).toHaveValue("85"));
    fireEvent.click(screen.getByRole("button", { name: "自動スキップを戻す" }));
    expect(slider).toHaveValue("25");
    expect(await screen.findByRole("button", { name: "CMをスキップ" })).toBeInTheDocument();
  });

  it("再生中の開始点と終了点を手動のCM区間として記録する", async () => {
    render(
      <ArchiveReplayWindow
        threadPacer={createRequestPacer(0)}
        archiveReplayEventBus={new MemoryArchiveReplayOverlayEventBus()}
        mainThreadSyncPublisher={mainThreadSyncPublisher}
        overlayPlatform={
          {
            show: vi.fn(async () => {}),
            hide: vi.fn(async () => {}),
          } as unknown as CommentOverlayWindowPlatform
        }
        seekRequestSubscriber={async () => () => {}}
      />,
    );
    fireEvent.change(screen.getByLabelText("実況スレッドURL"), {
      target: { value: "https://example.com/thread-a/" },
    });
    fireEvent.click(screen.getByRole("button", { name: "スレ一覧を読み込む" }));
    await screen.findByText("スレ1: 架空の実況");
    fireEvent.click(screen.getByRole("button", { name: "ここからCMを記録" }));
    expect(screen.getByRole("button", { name: "ここまでCMを記録" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "5秒進める" }));
    fireEvent.click(screen.getByRole("button", { name: "ここまでCMを記録" }));
    expect(screen.getByText(/CM候補（全1件：提案\d件・参考\d件）/)).toBeInTheDocument();
  });

  it("1秒操作は再生位置を移動し、シークバーを動かしてもOverlayをリセットしない", async () => {
    const bus = new MemoryArchiveReplayOverlayEventBus();
    render(
      <ArchiveReplayWindow
        threadPacer={createRequestPacer(0)}
        archiveReplayEventBus={bus}
        mainThreadSyncPublisher={mainThreadSyncPublisher}
        overlayPlatform={
          {
            show: vi.fn(async () => {}),
            hide: vi.fn(async () => {}),
          } as unknown as CommentOverlayWindowPlatform
        }
        seekRequestSubscriber={async () => () => {}}
      />,
    );
    fireEvent.change(screen.getByLabelText("実況スレッドURL"), {
      target: { value: "https://example.com/thread-a/" },
    });
    fireEvent.click(screen.getByRole("button", { name: "スレ一覧を読み込む" }));
    await screen.findByText("スレ1: 架空の実況");
    await waitFor(() => expect(bus.events.some((event) => event.type === "comment")).toBe(true));
    const resets = bus.events.filter((event) => event.type === "reset").length;
    const slider = screen.getByRole("slider", { name: "過去実況の再生位置" });
    fireEvent.click(screen.getByRole("button", { name: "-1秒" }));
    expect(slider).toHaveValue("0");
    fireEvent.click(screen.getByRole("button", { name: "+1秒" }));
    expect(slider).toHaveValue("1");
    fireEvent.click(screen.getByRole("button", { name: "-1秒" }));
    expect(slider).toHaveValue("0");
    fireEvent.change(slider, { target: { value: "10" } });
    await waitFor(() =>
      expect(
        bus.events.filter(
          (event) => event.type === "comment" && event.comment.responseNumber === 2,
        ),
      ).toHaveLength(1),
    );
    expect(bus.events.filter((event) => event.type === "reset")).toHaveLength(resets);
    expect(bus.events.some((event) => event.type === "seek")).toBe(true);
  });

  it("開始日時を省略して読み込み、レスの時刻へシークできる", async () => {
    const archiveReplayEventBus = new MemoryArchiveReplayOverlayEventBus();
    const hide = vi.fn(async () => {});
    const overlayPlatform = {
      show: vi.fn(async () => {}),
      hide,
    } as unknown as CommentOverlayWindowPlatform;
    render(
      <div className="browser-shell">
        <ArchiveReplayWindow
          threadPacer={createRequestPacer(0)}
          archiveReplayEventBus={archiveReplayEventBus}
          mainThreadSyncPublisher={mainThreadSyncPublisher}
          overlayPlatform={overlayPlatform}
          seekRequestSubscriber={async () => () => {}}
        />
      </div>,
    );

    expect(screen.getByTestId("archive-replay-window")).toHaveAttribute("data-theme", "dark");

    fireEvent.change(screen.getByLabelText("実況スレッドURL"), {
      target: { value: "https://example.com/thread-a/" },
    });
    fireEvent.click(screen.getByRole("button", { name: "スレ一覧を読み込む" }));

    expect(await screen.findByText("スレ1: 架空の実況")).toBeInTheDocument();
    expect(getThreadMock).toHaveBeenCalledWith("https://example.com/thread-a/", {
      expectedResCount: undefined,
    });
    fireEvent.click(screen.getByRole("button", { name: "ここで合っている" }));
    // 読み込み結果の描画後もOverlayへの配信は非同期で続くため、配信そのものの完了を待つ。
    await waitFor(() => {
      expect(
        archiveReplayEventBus.events.some(
          (event) => event.type === "comment" && event.comment.responseNumber === 1,
        ),
      ).toBe(true);
    });

    fireEvent.click(screen.getByRole("button", { name: "5秒進める" }));
    expect(screen.getByRole("slider", { name: "過去実況の再生位置" })).toHaveValue("5");
    fireEvent.click(screen.getByRole("button", { name: "5秒戻す" }));
    expect(screen.getByRole("slider", { name: "過去実況の再生位置" })).toHaveValue("0");

    fireEvent.click(screen.getByRole("button", { name: "再生中のスレをアプリ本体で開く" }));
    expect(mainThreadSyncPublisher).toHaveBeenCalledWith(
      expect.objectContaining({
        threadUrl: "https://example.com/thread-a/",
        responseNumber: 1,
        title: "架空の実況",
      }),
    );

    expect(screen.getByRole("combobox", { name: "アプリ本体のスレ画面の追従" })).toHaveValue(
      "live",
    );
    fireEvent.change(screen.getByRole("combobox", { name: "アプリ本体のスレ画面の追従" }), {
      target: { value: "position" },
    });
    expect(mainThreadSyncPublisher).toHaveBeenLastCalledWith(
      expect.objectContaining({ followMode: "position" }),
    );
    mainThreadSyncPublisher.mockClear();

    fireEvent.click(screen.getByRole("button", { name: "5秒進める" }));
    expect(screen.getByRole("slider", { name: "過去実況の再生位置" })).toHaveValue("5");
    fireEvent.click(screen.getByRole("button", { name: "5秒進める" }));
    expect(mainThreadSyncPublisher).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByRole("button", { name: "ここで合っている" }));
    expect(screen.getByText(/同期点 2件 \/ 有効なCM合計 1件/)).toBeInTheDocument();
    expect(mainThreadSyncPublisher).toHaveBeenLastCalledWith(
      expect.objectContaining({
        responseNumber: 2,
        playbackAt: Date.parse("2026-09-16T23:30:10+09:00"),
      }),
    );
    await waitFor(() => {
      expect(
        archiveReplayEventBus.events.some(
          (event) => event.type === "comment" && event.comment.responseNumber === 2,
        ),
      ).toBe(true);
    });
    fireEvent.change(screen.getByRole("combobox", { name: "アプリ本体のスレ画面の追従" }), {
      target: { value: "off" },
    });
    expect(mainThreadSyncPublisher).toHaveBeenLastCalledWith(
      expect.objectContaining({ followMode: "off" }),
    );
    mainThreadSyncPublisher.mockClear();
    fireEvent.click(screen.getByRole("button", { name: "5秒戻す" }));
    expect(mainThreadSyncPublisher).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "最初から" }));
    expect(archiveReplayEventBus.events.filter((event) => event.type === "reset")).not.toHaveLength(
      0,
    );

    fireEvent.click(screen.getByRole("button", { name: "過去実況再生を閉じる" }));
    expect(hide).toHaveBeenCalled();
    expect(archiveReplayEventBus.events.some((event) => event.type === "stop")).toBe(true);
  });

  it("Overlayの再接続完了後にresetを送り、最初のコメントを取りこぼさない", async () => {
    const archiveReplayEventBus = new MemoryArchiveReplayOverlayEventBus();
    let finishShow: (() => void) | undefined;
    const showOverlay = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finishShow = resolve;
        }),
    );
    const overlayPlatform = {
      show: showOverlay,
      hide: vi.fn(async () => {}),
    } as unknown as CommentOverlayWindowPlatform;
    render(
      <ArchiveReplayWindow
        threadPacer={createRequestPacer(0)}
        archiveReplayEventBus={archiveReplayEventBus}
        mainThreadSyncPublisher={mainThreadSyncPublisher}
        overlayPlatform={overlayPlatform}
        seekRequestSubscriber={async () => () => {}}
      />,
    );

    fireEvent.change(screen.getByLabelText("実況スレッドURL"), {
      target: { value: "https://example.com/thread-a/" },
    });
    fireEvent.click(screen.getByRole("button", { name: "スレ一覧を読み込む" }));
    expect(await screen.findByText("スレ1: 架空の実況")).toBeInTheDocument();
    await waitFor(() => expect(showOverlay).toHaveBeenCalled());
    expect(archiveReplayEventBus.events.some((event) => event.type === "comment")).toBe(false);

    await act(async () => finishShow?.());
    await waitFor(() => {
      expect(
        archiveReplayEventBus.events.some(
          (event) => event.type === "comment" && event.comment.responseNumber === 1,
        ),
      ).toBe(true);
    });

    const resetIndex = archiveReplayEventBus.events.findIndex((event) => event.type === "reset");
    const commentIndex = archiveReplayEventBus.events.findIndex(
      (event) => event.type === "comment",
    );
    expect(resetIndex).toBeGreaterThanOrEqual(0);
    expect(commentIndex).toBeGreaterThan(resetIndex);
  });

  it("Main追従を有効にするとスレ境界で同期先を切り替える", async () => {
    getThreadMock.mockImplementation(async (threadUrl: string) => ({
      url: threadUrl,
      title: threadUrl.includes("thread-b") ? "架空の実況B" : "架空の実況A",
      res: [
        {
          num: 1,
          name: "名無し",
          mail: "",
          date: threadUrl.includes("thread-b")
            ? "2026/09/16(水) 23:30:10"
            : "2026/09/16(水) 23:30:00",
          message: "投稿",
        },
      ],
    }));

    render(
      <ArchiveReplayWindow
        threadPacer={createRequestPacer(0)}
        mainThreadSyncPublisher={mainThreadSyncPublisher}
        overlayPlatform={
          {
            show: vi.fn(async () => {}),
            hide: vi.fn(async () => {}),
          } as unknown as CommentOverlayWindowPlatform
        }
        seekRequestSubscriber={async () => () => {}}
      />,
    );

    fireEvent.change(screen.getByLabelText("実況スレッドURL"), {
      target: {
        value: "https://example.com/thread-a/\nhttps://example.com/thread-b/",
      },
    });
    fireEvent.click(screen.getByRole("button", { name: "スレ一覧を読み込む" }));
    expect(await screen.findByText("スレ2: 架空の実況B")).toBeInTheDocument();

    // 同期の通知は描画後のeffectで送るため、表示だけを待つと通知前に判定することがある。
    await waitFor(() =>
      expect(mainThreadSyncPublisher).toHaveBeenLastCalledWith(
        expect.objectContaining({ threadUrl: "https://example.com/thread-a/" }),
      ),
    );

    fireEvent.click(screen.getByRole("button", { name: "5秒進める" }));
    fireEvent.click(screen.getByRole("button", { name: "5秒進める" }));
    expect(mainThreadSyncPublisher).toHaveBeenLastCalledWith(
      expect.objectContaining({
        threadUrl: "https://example.com/thread-b/",
        responseNumber: 1,
        title: "架空の実況B",
      }),
    );
  });

  const renderWindow = (
    seekRequestSubscriber: (
      listener: (request: ArchiveReplaySeekRequest) => void,
    ) => Promise<() => void> = async () => () => {},
  ) =>
    render(
      <ArchiveReplayWindow
        threadPacer={createRequestPacer(0)}
        archiveReplayEventBus={new MemoryArchiveReplayOverlayEventBus()}
        mainThreadSyncPublisher={mainThreadSyncPublisher}
        overlayPlatform={
          {
            show: vi.fn(async () => {}),
            hide: vi.fn(async () => {}),
          } as unknown as CommentOverlayWindowPlatform
        }
        seekRequestSubscriber={seekRequestSubscriber}
      />,
    );
  const loadUrls = (...threadUrls: string[]) => {
    fireEvent.change(screen.getByLabelText("実況スレッドURL"), {
      target: { value: threadUrls.join("\n") },
    });
    fireEvent.click(screen.getByRole("button", { name: "スレ一覧を読み込む" }));
  };

  it("1秒操作の直後に別の場所へ移動したら、移動先を同期点として記録しない", async () => {
    renderWindow();
    loadUrls("https://example.com/thread-a/");
    await screen.findByText("スレ1: 架空の実況");
    vi.useFakeTimers();
    try {
      // 微調整だけなら、落ち着いた位置を記録する。
      fireEvent.click(screen.getByRole("button", { name: "+1秒" }));
      act(() => {
        vi.advanceTimersByTime(5_000);
      });
      expect(screen.getByText(/同期点 1件/)).toBeInTheDocument();

      const slider = screen.getByRole("slider", { name: "過去実況の再生位置" });
      const moves = [
        () => fireEvent.click(screen.getByRole("button", { name: "5秒進める" })),
        () => fireEvent.click(screen.getByRole("button", { name: "5秒戻す" })),
        () => fireEvent.change(slider, { target: { value: "300" } }),
        () => fireEvent.click(screen.getByRole("button", { name: "最初から" })),
      ];
      for (const move of moves) {
        fireEvent.click(screen.getByRole("button", { name: "+1秒" }));
        move();
        act(() => {
          vi.advanceTimersByTime(6_000);
        });
        expect(screen.getByText(/同期点 1件/)).toBeInTheDocument();
      }

      // 移動した後に微調整した位置は、これまでどおり記録する。
      fireEvent.click(screen.getByRole("button", { name: "5秒進める" }));
      fireEvent.click(screen.getByRole("button", { name: "+1秒" }));
      act(() => {
        vi.advanceTimersByTime(5_000);
      });
      expect(screen.getByText(/同期点 2件/)).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("移動した後に再生で進んだ分を保って、移動前の動画とのずれへ戻す", async () => {
    renderWindow();
    loadUrls("https://example.com/thread-a/");
    await screen.findByText("スレ1: 架空の実況");
    const undo = screen.getByRole("button", { name: "移動前に戻る" });
    const slider = screen.getByRole<HTMLInputElement>("slider", { name: "過去実況の再生位置" });
    expect(undo).toBeDisabled();
    // 動かない操作は控えを作らない。
    fireEvent.click(screen.getByRole("button", { name: "5秒戻す" }));
    expect(undo).toBeDisabled();

    vi.useFakeTimers();
    try {
      // 1回のドラッグは、通過した位置の数によらず1回の移動として扱う。
      fireEvent.pointerDown(slider);
      for (const value of ["200", "400", "600"]) fireEvent.change(slider, { target: { value } });
      fireEvent.pointerUp(slider);
      fireEvent.pointerDown(slider);
      fireEvent.change(slider, { target: { value: "670" } });
      fireEvent.pointerUp(slider);
      fireEvent.click(screen.getByRole("button", { name: "再生" }));
      act(() => {
        vi.advanceTimersByTime(8_000);
      });
      fireEvent.click(screen.getByRole("button", { name: "停止" }));
      const played = Number(slider.value) - 670;
      expect(played).toBeGreaterThan(7);
      // 移動後の微調整も、移動ごと取り消す。
      fireEvent.click(screen.getByRole("button", { name: "+1秒" }));
      fireEvent.click(undo);
      expect(Number(slider.value)).toBeCloseTo(600 + played, 1);
      expect(screen.getByRole("button", { name: "再生" })).toBeInTheDocument();
      // 待っていた同期点の記録も取り消すため、戻しただけでは同期点が増えない。
      act(() => {
        vi.advanceTimersByTime(6_000);
      });
      expect(screen.getByText(/同期点 0件/)).toBeInTheDocument();
      fireEvent.click(undo);
      expect(Number(slider.value)).toBeCloseTo(played, 1);
      expect(undo).toBeDisabled();
    } finally {
      vi.useRealTimers();
    }

    fireEvent.click(screen.getByRole("button", { name: "5秒進める" }));
    expect(undo).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "スレ一覧を読み込む" }));
    await screen.findByText("スレ1: 架空の実況");
    expect(undo).toBeDisabled();
  });

  it("自動スクロールを再生と別に切り替え、アプリ本体で開く操作では一度だけ表示を求める", async () => {
    renderWindow();
    const toggle = screen.getByRole("checkbox", { name: "再生に合わせて自動スクロール" });
    expect(toggle).toBeDisabled();
    loadUrls("https://example.com/thread-a/");
    await screen.findByText("スレ1: 架空の実況");
    expect(toggle).toBeChecked();
    // 同期の通知は描画後のeffectで送るため、表示だけを待つと通知前に判定することがある。
    await waitFor(() =>
      expect(mainThreadSyncPublisher).toHaveBeenLastCalledWith(
        expect.objectContaining({ autoScroll: true }),
      ),
    );
    fireEvent.click(toggle);
    expect(mainThreadSyncPublisher).toHaveBeenLastCalledWith(
      expect.objectContaining({ autoScroll: false, followMode: "live" }),
    );
    // スクロールを止めても、再生位置の通知は続ける。
    fireEvent.click(screen.getByRole("button", { name: "5秒進める" }));
    expect(mainThreadSyncPublisher).toHaveBeenLastCalledWith(
      expect.objectContaining({
        autoScroll: false,
        playbackAt: Date.parse("2026-09-16T23:30:05+09:00"),
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "再生中のスレをアプリ本体で開く" }));
    expect(mainThreadSyncPublisher).toHaveBeenLastCalledWith(
      expect.objectContaining({ autoScroll: false, scroll: "reveal" }),
    );
  });

  it("再生中にスレ画面から移動しても、描画前の再生の更新で元の位置へ引き戻さない", async () => {
    let requestSeek: ((request: ArchiveReplaySeekRequest) => void) | undefined;
    renderWindow(async (listener) => {
      requestSeek = listener;
      return () => {};
    });
    loadUrls("https://example.com/thread-a/");
    await screen.findByText("スレ1: 架空の実況");
    const slider = screen.getByRole<HTMLInputElement>("slider", { name: "過去実況の再生位置" });
    vi.useFakeTimers();
    try {
      fireEvent.click(screen.getByRole("button", { name: "再生" }));
      act(() => {
        vi.advanceTimersByTime(3_000);
      });
      expect(Number(slider.value)).toBeCloseTo(3, 1);
      // 別の窓からの要求は、画面へ反映される前に次のフレームの再生が進むことがある。
      act(() => {
        requestSeek?.({ threadUrl: "https://example.com/thread-a/", responseNumber: 2 });
        vi.advanceTimersByTime(40);
      });
      expect(Number(slider.value)).toBeCloseTo(10, 1);
      act(() => {
        vi.advanceTimersByTime(2_000);
      });
      expect(Number(slider.value)).toBeCloseTo(12, 1);
      fireEvent.click(screen.getByRole("button", { name: "停止" }));
      fireEvent.click(screen.getByRole("button", { name: "移動前に戻る" }));
      expect(Number(slider.value)).toBeCloseTo(5, 1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("スレ画面で選んだレスへ移動したら、同じ位置でも自動スクロールの再開を伝える", async () => {
    let requestSeek: ((request: ArchiveReplaySeekRequest) => void) | undefined;
    renderWindow(async (listener) => {
      requestSeek = listener;
      return () => {};
    });
    loadUrls("https://example.com/thread-a/");
    await screen.findByText("スレ1: 架空の実況");
    // 読み込み後の位置が通知されるまで待ち、移動の要求が読み込み済みのログで処理されるようにする。
    await waitFor(() => expect(mainThreadSyncPublisher).toHaveBeenCalled());
    for (const responseNumber of [1, 2]) {
      mainThreadSyncPublisher.mockClear();
      act(() => requestSeek?.({ threadUrl: "https://example.com/thread-a/", responseNumber }));
      expect(mainThreadSyncPublisher).toHaveBeenCalledTimes(1);
      expect(mainThreadSyncPublisher).toHaveBeenLastCalledWith(
        expect.objectContaining({ responseNumber, scroll: "resume" }),
      );
    }
    fireEvent.click(screen.getByRole("button", { name: "移動前に戻る" }));
    expect(mainThreadSyncPublisher).toHaveBeenLastCalledWith(
      expect.not.objectContaining({ scroll: expect.anything() }),
    );

    // 再生窓を前に出さない移動でも、できないときは理由が見えるように窓を出す。
    expect(openReplayWindowMock).not.toHaveBeenCalled();
    act(() =>
      requestSeek?.({
        threadUrl: "https://example.com/thread-a/",
        responseNumber: 999,
        background: true,
      }),
    );
    expect(openReplayWindowMock).toHaveBeenCalledTimes(1);
    expect(screen.getByText("このレスは読み込み済みの再生範囲にありません")).toBeInTheDocument();
  });

  it("取得に失敗したスレを画面に示し、読めたスレだけで再生を準備する", async () => {
    const loaded = await getThreadMock();
    getThreadMock.mockImplementation(async (threadUrl: string) =>
      threadUrl.includes("thread-b")
        ? { url: threadUrl, title: null, res: [], message: "読み込めません" }
        : loaded,
    );
    renderWindow();
    loadUrls("https://example.com/thread-a/", "https://example.com/thread-b/");
    expect(await screen.findByText("スレ1: 架空の実況")).toBeInTheDocument();
    expect(
      screen.getByText("取得失敗: https://example.com/thread-b/: 読み込めません"),
    ).toBeInTheDocument();
    expect(screen.queryByText(/^スレ2:/)).not.toBeInTheDocument();
  });

  it("読み込みを止めると、残りを取得せずに読めた分を表示する", async () => {
    const loaded = await getThreadMock();
    getThreadMock.mockClear();
    getThreadMock.mockImplementation((threadUrl: string) =>
      threadUrl.includes("thread-a") ? Promise.resolve(loaded) : new Promise(() => {}),
    );
    renderWindow();
    loadUrls(
      "https://example.com/thread-a/",
      "https://example.com/thread-b/",
      "https://example.com/thread-c/",
    );
    await screen.findByText(/1\/3件/);
    fireEvent.click(screen.getByRole("button", { name: "読み込みを止める" }));
    expect(await screen.findByText("スレ1: 架空の実況")).toBeInTheDocument();
    expect(screen.getByText(/読み込みを止めたため、2件は未取得です/)).toBeInTheDocument();
    expect(getThreadMock).toHaveBeenCalledTimes(2);
  });

  it("dat落ちしたスレを読み直すときは、読めた件数を伝えて再取得を省けるようにする", async () => {
    const loaded = await getThreadMock();
    getThreadMock.mockResolvedValue({ ...loaded, expired: true });
    renderWindow();
    loadUrls("https://example.com/thread-a/");
    await screen.findByText("スレ1: 架空の実況");
    fireEvent.click(screen.getByRole("button", { name: "スレ一覧を読み込む" }));
    await waitFor(() =>
      expect(getThreadMock).toHaveBeenLastCalledWith("https://example.com/thread-a/", {
        expectedResCount: 2,
      }),
    );
  });
});
