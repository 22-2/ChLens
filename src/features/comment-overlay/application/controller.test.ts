import type { IRes } from "src/service-container/interfaces";
import { describe, expect, it, vi } from "vite-plus/test";

import { type CommentOverlayEventBus, MemoryCommentOverlayEventBus } from "../domain";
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

  it.each([
    { reason: "満了", detail: { count: 40, expired: false } },
    { reason: "dat落ち", detail: { count: 31, expired: true } },
  ])(
    "切り替えた本流スレが終わったら、開いているスレのコメントを再び流す: $reason",
    async ({ detail }) => {
      vi.useFakeTimers();
      try {
        const targetUrl = "https://example.test/test/read.cgi/live/1700000000/";
        const mainstreamUrl = "https://example.test/test/read.cgi/live/1700000001/";
        vi.setSystemTime(1_700_000_060_000);
        let boardCall = 0;
        let ended = false;
        const createResponses = (count: number) =>
          Array.from({ length: count }, (_, index) => response(index + 1, `レス${index + 1}`));
        const eventBus = new MemoryCommentOverlayEventBus();
        const controller = new CommentOverlayController({
          eventBus,
          platform: createBrowserCommentOverlayPlatform(),
          multiThreadSource: {
            getThreads: async () => {
              boardCall += 1;
              const title = "番組実況 ★5";
              const mainstreamCount = boardCall >= 3 ? 30 : 1;
              return {
                threads: [
                  { url: targetUrl, title, resCount: 3, createdAt: 1_700_000_000_000 },
                  {
                    url: mainstreamUrl,
                    title,
                    resCount: mainstreamCount,
                    createdAt: 1_700_000_001_000,
                  },
                ],
                message: null,
              };
            },
            // 満了を少ないレス数で再現し、並行実行でもテストの制限時間に収める。
            getResponseLimit: async () => 40,
            getThread: async () => ({
              url: mainstreamUrl,
              title: "番組実況 ★5",
              res: createResponses(ended ? detail.count : 30),
              expired: ended && detail.expired,
            }),
          },
          getSettings: () => ({
            durationSeconds: 6,
            commentOpacity: 0.95,
            imageOpacity: 0.95,
            maxQueueSize: 64,
            fetchAllCandidateThreads: true,
          }),
        });
        const wasSent = (responseNumber: number) =>
          eventBus.events.some(
            (event) =>
              event.type === "batch" &&
              event.batch.comments.some(
                (comment) =>
                  comment.responseNumber === responseNumber &&
                  comment.sourceThreadUrl !== mainstreamUrl,
              ),
          );

        await controller.start(targetUrl, createResponses(3));
        await vi.advanceTimersByTimeAsync(20_000);
        expect(eventBus.events).toContainEqual(
          expect.objectContaining({ type: "source-filter", keepSourceThreadUrl: mainstreamUrl }),
        );

        controller.syncThread(targetUrl, createResponses(4));
        await vi.advanceTimersByTimeAsync(0);
        expect(wasSent(4)).toBe(false);

        ended = true;
        await vi.advanceTimersByTimeAsync(10_000);
        controller.syncThread(targetUrl, createResponses(5));
        await vi.advanceTimersByTimeAsync(0);
        expect(wasSent(5)).toBe(true);

        await controller.stop();
      } finally {
        vi.useRealTimers();
      }
    },
  );
});
