import type { IRes } from "src/service-container/interfaces";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import {
  type CommentOverlayEventBus,
  DEFAULT_COMMENT_OVERLAY_SETTINGS,
  MemoryCommentOverlayEventBus,
} from "../domain";
import { createBrowserCommentOverlayPlatform } from "../platform/browser";
import { CommentOverlayController } from "./controller";
import type { CommentOverlayMultiThreadSource } from "./multi-thread-session";

function response(num: number, message: string): IRes {
  return {
    num,
    name: "名無し",
    mail: "",
    date: "2026/08/30(日) 12:00:00",
    message,
  };
}

async function waitForPublishedEvents(): Promise<void> {
  // controllerはイベント順序を直列化するため、キューのmicrotaskが完了するまで待つ。
  await Promise.resolve();
  await Promise.resolve();
}

describe("CommentOverlayController", () => {
  it("表示IPCの途中で停止と再開を要求しても受付順に完了し、繰り返し再表示できる", async () => {
    const platform = createBrowserCommentOverlayPlatform();
    let releaseShow: (() => void) | undefined;
    let nativeVisible = false;
    const operations: string[] = [];
    const show = vi
      .spyOn(platform, "show")
      .mockImplementationOnce(async () => {
        operations.push("show-start");
        await new Promise<void>((resolve) => {
          releaseShow = resolve;
        });
        nativeVisible = true;
        operations.push("show-end");
      })
      .mockImplementation(async () => {
        nativeVisible = true;
        operations.push("show");
      });
    vi.spyOn(platform, "hide").mockImplementation(async () => {
      nativeVisible = false;
      operations.push("hide");
    });
    const controller = new CommentOverlayController({
      eventBus: new MemoryCommentOverlayEventBus(),
      platform,
    });
    const threadUrl = "https://example.com/thread/1";
    const first = controller.start(threadUrl);
    await vi.waitFor(() => expect(releaseShow).toBeDefined());
    const stop = controller.stop();
    const restart = controller.start(threadUrl);
    expect(operations).toEqual(["show-start"]);
    releaseShow?.();
    await Promise.all([first, stop, restart]);
    expect(operations).toEqual(["show-start", "show-end", "hide", "show"]);
    expect(nativeVisible).toBe(true);
    expect(controller.getSnapshot()).toMatchObject({ visible: true, state: { status: "running" } });
    for (let index = 0; index < 30; index += 1) {
      await controller.stop();
      expect(nativeVisible).toBe(false);
      await controller.start(threadUrl);
      expect(nativeVisible).toBe(true);
    }
    // nativeとキャッシュがずれた場合でも、再表示要求を省略しない。
    nativeVisible = false;
    await controller.setVisible(true);
    expect(nativeVisible).toBe(true);
    expect(show).toHaveBeenCalledTimes(33);
  });

  it("表示IPCが失敗しても次のON/OFF操作を実行できる", async () => {
    const platform = createBrowserCommentOverlayPlatform();
    vi.spyOn(platform, "show")
      .mockRejectedValueOnce(new Error("表示失敗"))
      .mockResolvedValue(undefined);
    const hide = vi.spyOn(platform, "hide");
    const controller = new CommentOverlayController({
      eventBus: new MemoryCommentOverlayEventBus(),
      platform,
    });
    await expect(controller.setVisible(true)).rejects.toThrow("表示失敗");
    await controller.setVisible(false);
    await controller.setVisible(true);
    expect(hide).toHaveBeenCalledOnce();
    expect(controller.getSnapshot()).toMatchObject({ visible: true, error: null });
  });

  it("開始時の既存レスをbaselineにして、新着だけをeventへ送る", async () => {
    const eventBus = new MemoryCommentOverlayEventBus();
    const controller = new CommentOverlayController({
      eventBus,
      platform: createBrowserCommentOverlayPlatform(),
    });
    const threadUrl = "https://example.test/thread/1";

    controller.syncThread(threadUrl, [response(1, "既存レス")]);
    await controller.start(threadUrl);
    expect(eventBus.events[0]).toMatchObject({
      type: "reset",
      batch: { comments: [] },
    });

    controller.syncThread(threadUrl, [response(1, "既存レス"), response(2, "新着レス")]);
    await waitForPublishedEvents();

    expect(eventBus.events).toHaveLength(2);
    const newCommentEvent = eventBus.events[1];
    expect(newCommentEvent?.type).toBe("batch");
    if (newCommentEvent?.type === "batch") {
      expect(newCommentEvent.batch.comments.map((comment) => comment.responseNumber)).toEqual([2]);
    }

    controller.syncThread(threadUrl, [response(1, "既存レス"), response(2, "新着レス")]);
    await waitForPublishedEvents();
    expect(eventBus.events).toHaveLength(2);
  });

  it("1レスに含まれる複数の画像URLをすべてOverlayへ送る", async () => {
    const eventBus = new MemoryCommentOverlayEventBus();
    const controller = new CommentOverlayController({
      eventBus,
      platform: createBrowserCommentOverlayPlatform(),
    });
    const threadUrl = "https://example.test/thread/1";
    const urls = ["https://example.test/a.png", "https://example.test/b.jpg"];
    await controller.start(threadUrl, [response(1, "既存レス")]);
    controller.syncThread(threadUrl, [response(2, `${urls[0]}<br>${urls[1]}`)]);
    await waitForPublishedEvents();
    expect(eventBus.events[1]).toMatchObject({
      type: "batch",
      batch: { comments: [{ responseNumber: 2, imageUrls: urls }] },
    });
  });

  it("対象外のスレッドを同期しても実況対象を切り替えない", async () => {
    const eventBus = new MemoryCommentOverlayEventBus();
    const controller = new CommentOverlayController({
      eventBus,
      platform: createBrowserCommentOverlayPlatform(),
    });
    const targetUrl = "https://example.test/thread/1";
    const otherUrl = "https://example.test/thread/2";

    await controller.start(targetUrl, [response(4, "対象スレ")]);
    controller.syncThread(otherUrl, [response(1, "別スレ")]);
    await waitForPublishedEvents();

    expect(controller.getSnapshot().state.targetThreadUrl).toBe(targetUrl);
    expect(eventBus.events).toHaveLength(1);
  });

  it("自分の新着レスと通知コメントをOverlayへ流す", async () => {
    const eventBus = new MemoryCommentOverlayEventBus();
    const controller = new CommentOverlayController({
      eventBus,
      platform: createBrowserCommentOverlayPlatform(),
    });
    const threadUrl = "https://example.test/thread/1";

    await controller.start(threadUrl, [response(1, "既存レス")]);
    controller.syncThread(threadUrl, [response(1, "既存レス"), response(2, "自分のレス")], {
      ownResponseNumbers: new Set([2]),
      updateIntervalMilliseconds: 5_000,
    });
    await controller.publishSystemMessage(threadUrl, "次のスレッドへ移動します");
    await waitForPublishedEvents();

    expect(eventBus.events[1]).toMatchObject({
      type: "batch",
      batch: {
        comments: [{ responseNumber: 2, isOwn: true }],
        updateIntervalMilliseconds: 5_000,
      },
    });
    expect(eventBus.events[2]).toMatchObject({
      type: "system",
      threadUrl,
      comment: {
        text: "次のスレッドへ移動します",
        isSystem: true,
      },
    });
  });

  it("停止後は新着を送らず、Overlayを非表示にする", async () => {
    const eventBus = new MemoryCommentOverlayEventBus();
    const controller = new CommentOverlayController({
      eventBus,
      platform: createBrowserCommentOverlayPlatform(),
    });
    const threadUrl = "https://example.test/thread/1";

    await controller.start(threadUrl, [response(1, "既存レス")]);
    await controller.stop();
    controller.syncThread(threadUrl, [response(1, "既存レス"), response(2, "停止後")]);
    await waitForPublishedEvents();

    expect(controller.getSnapshot().state.status).toBe("stopped");
    expect(controller.getSnapshot().visible).toBe(false);
    expect(controller.getSnapshot().error).toBeNull();
    expect(eventBus.events).toHaveLength(1);
  });

  it("実況開始時の設定を正規化してreset eventへ含める", async () => {
    const eventBus = new MemoryCommentOverlayEventBus();
    const controller = new CommentOverlayController({
      eventBus,
      platform: createBrowserCommentOverlayPlatform(),
      getSettings: () => ({
        durationSeconds: 1,
        commentOpacity: -1,
        imageOpacity: 5,
        maxQueueSize: 12.6,
      }),
    });

    await controller.start("https://example.test/thread/1", [response(1, "既存レス")]);

    expect(eventBus.events[0]).toMatchObject({
      type: "reset",
      settings: {
        durationSeconds: 2,
        commentOpacity: 0.1,
        imageOpacity: 1,
        maxQueueSize: 13,
      },
    });
  });

  it("開始eventの送信に失敗したら停止状態へ戻し、再試行成功時にエラーを消す", async () => {
    const publish = vi
      .fn<CommentOverlayEventBus["publish"]>()
      .mockRejectedValueOnce(new Error("送信失敗"))
      .mockResolvedValue(undefined);
    const eventBus: CommentOverlayEventBus = {
      publish,
      subscribe: vi.fn(async () => () => {}),
    };
    const controller = new CommentOverlayController({
      eventBus,
      platform: createBrowserCommentOverlayPlatform(),
    });
    const threadUrl = "https://example.test/thread/1";

    await expect(controller.start(threadUrl, [response(1, "既存レス")])).rejects.toThrow(
      "送信失敗",
    );

    expect(controller.getSnapshot().state.status).toBe("stopped");
    expect(controller.getSnapshot().visible).toBe(false);
    expect(controller.getSnapshot().error).toContain("開始に失敗しました");

    await controller.start(threadUrl, [response(1, "既存レス")]);

    expect(controller.getSnapshot().state.status).toBe("running");
    expect(controller.getSnapshot().error).toBeNull();
  });

  it("実況中の設定変更をsettings eventへ送り、停止時に購読を解除する", async () => {
    const eventBus = new MemoryCommentOverlayEventBus();
    const settingsListenerRef = { current: null as (() => void) | null };
    const unsubscribe = vi.fn(() => {
      settingsListenerRef.current = null;
    });
    let settings = {
      durationSeconds: 6,
      commentOpacity: 0.95,
      imageOpacity: 0.95,
      maxQueueSize: 64,
    };
    const controller = new CommentOverlayController({
      eventBus,
      platform: createBrowserCommentOverlayPlatform(),
      getSettings: () => settings,
      subscribeSettings: (listener) => {
        settingsListenerRef.current = listener;
        return unsubscribe;
      },
    });
    const threadUrl = "https://example.test/thread/1";

    await controller.start(threadUrl, [response(1, "既存レス")]);
    settings = {
      durationSeconds: 4,
      commentOpacity: 0.5,
      imageOpacity: 0.5,
      maxQueueSize: 12,
    };
    settingsListenerRef.current?.();
    await waitForPublishedEvents();

    expect(eventBus.events[1]).toMatchObject({
      type: "settings",
      settings,
    });

    await controller.stop();

    expect(unsubscribe).toHaveBeenCalledTimes(1);
    expect(settingsListenerRef.current).toBeNull();
  });

  it("スレッドsnapshotを直近8件までに制限する", () => {
    const controller = new CommentOverlayController({
      eventBus: new MemoryCommentOverlayEventBus(),
      platform: createBrowserCommentOverlayPlatform(),
    });

    for (let index = 1; index <= 9; index += 1) {
      controller.syncThread(`https://example.test/thread/${index}`, [response(index, "レス")]);
    }

    expect(controller.getThreadResponses("https://example.test/thread/1")).toBeNull();
    expect(controller.getThreadResponses("https://example.test/thread/2")).not.toBeNull();
    expect(controller.getThreadResponses("https://example.test/thread/9")).not.toBeNull();
  });

  it("巨大なスレッドsnapshotは最新2000レスだけを保持する", () => {
    const controller = new CommentOverlayController({
      eventBus: new MemoryCommentOverlayEventBus(),
      platform: createBrowserCommentOverlayPlatform(),
    });
    const threadUrl = "https://example.test/thread/large";
    const responses = Array.from({ length: 2_001 }, (_, index) => response(index + 1, "レス"));

    controller.syncThread(threadUrl, responses);

    const snapshot = controller.getThreadResponses(threadUrl);
    expect(snapshot).toHaveLength(2_000);
    expect(snapshot?.[0]?.num).toBe(2);
    expect(snapshot?.at(-1)?.num).toBe(2_001);
  });

  describe("自動スレ移動の引き継ぎ先", () => {
    const first = "https://example.test/thread/1";
    const second = "https://example.test/thread/2";
    const third = "https://example.test/thread/3";

    async function startController(): Promise<CommentOverlayController> {
      const controller = new CommentOverlayController({
        eventBus: new MemoryCommentOverlayEventBus(),
        platform: createBrowserCommentOverlayPlatform(),
      });
      await controller.start(first, [response(1, "既存レス")]);
      return controller;
    }

    it("実況の対象からの移動だけを予約し、引き継いだら予約を消す", async () => {
      const controller = await startController();

      controller.reserveHandoff(third, second);
      expect(controller.getSnapshot().handoffThreadUrl).toBeNull();

      controller.reserveHandoff(first, second);
      expect(controller.getSnapshot()).toMatchObject({
        state: { targetThreadUrl: first },
        handoffThreadUrl: second,
      });

      await controller.start(second, [response(1, "移動先のレス")]);
      expect(controller.getSnapshot()).toMatchObject({
        state: { targetThreadUrl: second },
        handoffThreadUrl: null,
      });
    });

    it("引き継ぐ前に続けて移動したら最後の移動先を予約し、元のスレへ戻ったら予約を消す", async () => {
      const controller = await startController();

      controller.reserveHandoff(first, second);
      controller.reserveHandoff(second, third);
      expect(controller.getSnapshot().handoffThreadUrl).toBe(third);

      controller.reserveHandoff(third, first);
      expect(controller.getSnapshot().handoffThreadUrl).toBeNull();
    });

    it("実況を止めたら予約を消し、停止中の移動は予約しない", async () => {
      const controller = await startController();
      controller.reserveHandoff(first, second);

      await controller.stop();
      expect(controller.getSnapshot().handoffThreadUrl).toBeNull();

      controller.reserveHandoff(first, second);
      expect(controller.getSnapshot().handoffThreadUrl).toBeNull();
    });
  });

  describe("見ているスレへの追従", () => {
    const first = "https://example.test/thread/1";
    const second = "https://example.test/thread/2";
    const NOW = new Date(2026, 11, 31, 20, 0, 0).valueOf();

    /** 指定した秒数だけ前に投稿されたレス。 */
    function postedBefore(num: number, seconds: number): IRes {
      const date = new Date(Date.now() - seconds * 1_000);
      const time = [date.getHours(), date.getMinutes(), date.getSeconds()]
        .map((value) => String(value).padStart(2, "0"))
        .join(":");
      return {
        ...response(num, `レス${num}`),
        date: `${date.getFullYear()}/${date.getMonth() + 1}/${date.getDate()}(木) ${time}.00`,
      };
    }

    const screen = (visible: string[], open: string[] = visible) => ({
      visibleThreadUrls: new Set(visible),
      openThreadUrls: new Set(open),
    });

    async function startController() {
      const eventBus = new MemoryCommentOverlayEventBus();
      const controller = new CommentOverlayController({
        eventBus,
        platform: createBrowserCommentOverlayPlatform(),
      });
      controller.updateScreen(screen([first]));
      await controller.start(first, [response(1, "既存レス")]);
      const sentNumbers = () =>
        eventBus.events.flatMap((event) =>
          event.type === "batch"
            ? event.batch.comments.map((comment) => comment.responseNumber)
            : [],
        );
      return { controller, eventBus, sentNumbers };
    }

    beforeEach(() => {
      vi.useFakeTimers();
      vi.setSystemTime(NOW);
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    it("別のタブへ移ると一時停止し、画面のコメントは流し切って待機分だけを取り除く", async () => {
      const { controller, eventBus, sentNumbers } = await startController();

      controller.updateScreen(screen([second], [first, second]));
      controller.syncThread(first, [response(1, "既存レス"), postedBefore(2, 0)]);
      await controller.publishSystemMessage(first, "通知");
      await vi.advanceTimersByTimeAsync(0);

      expect(controller.getSnapshot()).toMatchObject({
        isPaused: true,
        visible: true,
        state: { status: "running", targetThreadUrl: first },
      });
      expect(eventBus.events.at(-1)).toMatchObject({
        type: "reset",
        batch: { threadUrl: first, comments: [] },
        preserveVisibleComments: true,
      });
      expect(sentNumbers()).toEqual([]);
    });

    it("戻ってくると、離れていた間のレスを飛ばして最新から再開する", async () => {
      const { controller, sentNumbers } = await startController();
      controller.updateScreen(screen([second], [first, second]));
      await vi.advanceTimersByTimeAsync(600_000);

      controller.updateScreen(screen([first], [first, second]));
      expect(controller.getSnapshot().isPaused).toBe(false);
      const missed = [postedBefore(2, 500), postedBefore(3, 60)];
      const options = { updateIntervalMilliseconds: 20_000 };
      controller.syncThread(first, [response(1, "既存レス"), ...missed], options);
      await vi.advanceTimersByTimeAsync(0);
      expect(sentNumbers()).toEqual([]);

      const latest = [...missed, postedBefore(4, 30), postedBefore(5, 10)];
      controller.syncThread(first, latest, options);
      // 追いついた後は、日時によらず新着をすべて流す。
      controller.syncThread(first, [...latest, postedBefore(6, 40)], options);
      await vi.advanceTimersByTimeAsync(0);
      expect(sentNumbers()).toEqual([5, 6]);
    });

    it("分割表示の片方に見えていれば、もう片方で別のスレを開いても続ける", async () => {
      const { controller, sentNumbers } = await startController();

      controller.updateScreen(screen([first, second]));
      controller.syncThread(first, [response(1, "既存レス"), response(2, "新着")]);
      await vi.advanceTimersByTimeAsync(0);

      expect(controller.getSnapshot().isPaused).toBe(false);
      expect(sentNumbers()).toEqual([2]);
    });

    it("同じタブで別のページを開くか、タブを閉じると終了する", async () => {
      const { controller } = await startController();

      controller.updateScreen(screen([second]));
      await vi.advanceTimersByTimeAsync(0);

      expect(controller.getSnapshot()).toMatchObject({
        isPaused: false,
        visible: false,
        state: { status: "stopped" },
      });
    });

    it("次スレへ移っても止めず、読み込む間に離れたら引き継いでから一時停止する", async () => {
      const { controller } = await startController();

      controller.reserveHandoff(first, second);
      controller.updateScreen(screen([second]));
      await vi.advanceTimersByTimeAsync(0);
      expect(controller.getSnapshot()).toMatchObject({
        isPaused: false,
        state: { status: "running" },
      });

      controller.updateScreen(screen([], [second]));
      await controller.start(second, [response(1, "移動先")], { preserveVisibleComments: true });
      expect(controller.getSnapshot()).toMatchObject({
        isPaused: true,
        state: { status: "running", targetThreadUrl: second },
      });
    });

    it("一時停止中に別のスレで始めると、そのスレへ切り替えて流す", async () => {
      const { controller, sentNumbers } = await startController();
      controller.updateScreen(screen([second], [first, second]));

      await controller.start(second, [response(1, "別スレ")]);
      controller.syncThread(second, [response(1, "別スレ"), response(2, "別スレの新着")]);
      await vi.advanceTimersByTimeAsync(0);

      expect(controller.getSnapshot()).toMatchObject({
        isPaused: false,
        state: { targetThreadUrl: second },
      });
      expect(sentNumbers()).toEqual([2]);
    });

    it("一時停止すると、分裂スレの取得も終える", async () => {
      const getThreads = vi.fn(async () => ({ threads: [], message: null }));
      const controller = new CommentOverlayController({
        eventBus: new MemoryCommentOverlayEventBus(),
        platform: createBrowserCommentOverlayPlatform(),
        multiThreadSource: { getThreads, getThread: vi.fn() },
        getSettings: () => ({
          ...DEFAULT_COMMENT_OVERLAY_SETTINGS,
          fetchAllCandidateThreads: true,
        }),
      });
      controller.updateScreen(screen([first]));
      await controller.start(first, [response(1, "既存レス")]);
      expect(getThreads).toHaveBeenCalledOnce();

      controller.updateScreen(screen([second], [first, second]));
      await vi.advanceTimersByTimeAsync(30_000);

      expect(getThreads).toHaveBeenCalledOnce();
      await controller.stop();
    });
  });

  it("Overlay側の非表示通知でMain側のvisible状態を同期する", async () => {
    const eventBus = new MemoryCommentOverlayEventBus();
    const platform = createBrowserCommentOverlayPlatform();
    let visibilityListener: ((visible: boolean) => void) | undefined;
    vi.spyOn(platform, "watchVisibility").mockImplementation(async (listener) => {
      visibilityListener = listener;
      return () => {};
    });
    const controller = new CommentOverlayController({ eventBus, platform });

    await controller.setVisible(true);
    visibilityListener?.(false);

    expect(controller.getSnapshot().visible).toBe(false);
  });

  it("分裂スレ取得モードでは候補の新着を取得元付きで送信する", async () => {
    const eventBus = new MemoryCommentOverlayEventBus();
    const candidateUrl = "https://example.test/thread/2";
    const source: CommentOverlayMultiThreadSource = {
      getThreads: vi.fn(async () => ({
        threads: [
          {
            url: "https://example.test/thread/1",
            title: "番組実況 ★5",
            resCount: 4,
            createdAt: 1,
          },
          {
            url: candidateUrl,
            title: "番組実況 ★5",
            resCount: 2,
            createdAt: 2,
          },
        ],
        message: null,
      })),
      getThread: vi.fn(async () => ({
        url: candidateUrl,
        title: "番組実況 ★5",
        res: [response(1, "候補の既存レス"), response(2, "候補の新着")],
      })),
    };
    const controller = new CommentOverlayController({
      eventBus,
      platform: createBrowserCommentOverlayPlatform(),
      multiThreadSource: source,
      getSettings: () => ({
        durationSeconds: 6,
        commentOpacity: 0.95,
        imageOpacity: 0.95,
        maxQueueSize: 64,
        fetchAllCandidateThreads: true,
      }),
    });

    await controller.start("https://example.test/thread/1", [response(1, "本流既存レス")]);
    await waitForPublishedEvents();

    const candidateEvent = eventBus.events.find(
      (event) =>
        event.type === "batch" && event.batch.comments[0]?.sourceThreadUrl === candidateUrl,
    );
    expect(candidateEvent?.type).toBe("batch");
    if (candidateEvent?.type === "batch") {
      expect(candidateEvent.batch.threadUrl).toBe("https://example.test/thread/1");
      expect(candidateEvent.batch.comments[0]).toMatchObject({
        sourceThreadUrl: candidateUrl,
        responseNumber: 1,
      });
    }
    await controller.stop();
  });

  it("候補の勢いが高くても開いているスレを流し続け、候補の取得を終えたら待機分を取り除く", async () => {
    vi.useFakeTimers();
    try {
      const targetUrl = "https://example.test/test/read.cgi/live/1700000000/";
      const candidateUrl = "https://example.test/test/read.cgi/live/1700000001/";
      const title = "番組実況 ★5";
      let candidateCount = 10;
      const createResponses = (count: number) =>
        Array.from({ length: count }, (_, index) => response(index + 1, `レス${index + 1}`));
      const eventBus = new MemoryCommentOverlayEventBus();
      const controller = new CommentOverlayController({
        eventBus,
        platform: createBrowserCommentOverlayPlatform(),
        multiThreadSource: {
          getThreads: async () => ({
            threads: [
              { url: targetUrl, title, resCount: 3, createdAt: 1_700_000_000_000 },
              {
                url: candidateUrl,
                title,
                resCount: candidateCount,
                createdAt: 1_700_000_001_000,
              },
            ],
            message: null,
          }),
          getThread: async () => {
            candidateCount += 30;
            return { url: candidateUrl, title, res: createResponses(candidateCount) };
          },
        },
        getSettings: () => ({
          ...DEFAULT_COMMENT_OVERLAY_SETTINGS,
          fetchAllCandidateThreads: true,
        }),
      });
      const sentFromTarget = () =>
        eventBus.events.flatMap((event) =>
          event.type === "batch"
            ? event.batch.comments
                .filter((comment) => comment.sourceThreadUrl === targetUrl)
                .map((comment) => comment.responseNumber)
            : [],
        );

      await controller.start(targetUrl, createResponses(3));
      await vi.advanceTimersByTimeAsync(40_000);
      controller.syncThread(targetUrl, createResponses(4));
      await vi.advanceTimersByTimeAsync(0);
      expect(sentFromTarget()).toEqual([4]);
      expect(eventBus.events.some((event) => event.type === "source-filter")).toBe(false);

      await vi.advanceTimersByTimeAsync(40_000);
      expect(eventBus.events).toContainEqual({
        version: 1,
        type: "source-filter",
        threadUrl: targetUrl,
        keepSourceThreadUrl: targetUrl,
      });
      await controller.stop();
    } finally {
      vi.useRealTimers();
    }
  });
});
