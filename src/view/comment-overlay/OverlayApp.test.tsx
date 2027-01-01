import "@testing-library/jest-dom/vitest";

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { StrictMode } from "react";
import { MemoryArchiveReplayOverlayEventBus } from "src/features/archive-replay/platform";
import type { CommentCandidate } from "src/features/comment-overlay/domain";
import {
  CommentScheduler,
  MemoryCommentOverlayEventBus,
} from "src/features/comment-overlay/domain";
import {
  type CommentOverlayGeometry,
  DEFAULT_COMMENT_OVERLAY_GEOMETRY,
} from "src/features/comment-overlay/platform";
import { createBrowserCommentOverlayPlatform } from "src/features/comment-overlay/platform/browser";
import {
  calculateCommentLaneHeight,
  COMMENT_OVERLAY_FONT_SIZE,
} from "src/features/comment-overlay/ui/OverlayStage";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { OverlayApp } from "./OverlayApp";
import { OVERLAY_STAGE_RECOVERY_DELAY_MS } from "./OverlayStageBoundary";

const { publishJump } = vi.hoisted(() => ({
  publishJump: vi.fn<() => Promise<void>>(),
}));

vi.mock("src/features/comment-overlay/platform/jump-events", () => ({
  publishCommentOverlayJump: publishJump,
}));

const THREAD_URL = "https://example.test/live/1";

const oldComment: CommentCandidate = {
  responseNumber: 1,
  text: "前回の実況",
  author: "名無し",
};

const restartedComment: CommentCandidate = {
  responseNumber: 1,
  text: "再開後の実況",
  author: "名無し",
};

const candidateComment: CommentCandidate = {
  responseNumber: 1,
  text: "候補スレの実況",
  author: "名無し",
  sourceThreadUrl: "https://example.test/live/2",
};

const targetComment: CommentCandidate = {
  responseNumber: 1,
  text: "本流スレの実況",
  author: "名無し",
  sourceThreadUrl: THREAD_URL,
};

describe("OverlayApp", () => {
  let scheduledFrame: FrameRequestCallback | null;

  beforeEach(() => {
    scheduledFrame = null;
    publishJump.mockReset();
    publishJump.mockResolvedValue(undefined);
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      scheduledFrame = callback;
      return 1;
    });
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("描画更新が繰り返されても同じバッチのコメントを順に流す", async () => {
    vi.useFakeTimers({ toNotFake: ["requestAnimationFrame", "cancelAnimationFrame"] });
    const eventBus = new MemoryCommentOverlayEventBus();
    const platform = createBrowserCommentOverlayPlatform();
    render(
      <StrictMode>
        <OverlayApp eventBus={eventBus} platform={platform} />
      </StrictMode>,
    );
    const comments = [1, 2, 3].map((responseNumber) => ({
      responseNumber,
      text: `実況コメント${responseNumber}`,
      author: "名無し",
    }));
    await act(async () => {
      await Promise.resolve();
      await eventBus.publish({
        version: 1,
        type: "batch",
        batch: { threadUrl: THREAD_URL, comments, latestResponseNumber: 3 },
      });
    });
    act(() => scheduledFrame?.(0));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    act(() => scheduledFrame?.(1_000));
    for (const comment of comments)
      expect(screen.getAllByText(comment.text).length).toBeGreaterThan(0);
  });

  it("まとめて届いたコメントを投稿時刻の間隔で流し、自分のレスは待たせない", async () => {
    vi.useFakeTimers({
      now: new Date("2026-08-30T12:00:05+09:00"),
      toNotFake: ["requestAnimationFrame", "cancelAnimationFrame"],
    });
    const eventBus = new MemoryCommentOverlayEventBus();
    render(<OverlayApp eventBus={eventBus} platform={createBrowserCommentOverlayPlatform()} />);
    const posted = (responseNumber: number, second: string, isOwn = false): CommentCandidate => ({
      responseNumber,
      text: `${second}秒の投稿`,
      author: "名無し",
      date: `2026/08/30(日) 12:00:${second}`,
      ...(isOwn ? { isOwn: true } : {}),
    });
    await act(async () => {
      await Promise.resolve();
      await eventBus.publish({
        version: 1,
        type: "batch",
        batch: {
          threadUrl: THREAD_URL,
          comments: [
            posted(1, "00.00"),
            posted(2, "00.50"),
            posted(3, "04.00"),
            posted(4, "05.00", true),
          ],
          latestResponseNumber: 4,
          updateIntervalMilliseconds: 5_000,
        },
      });
    });
    const shown = () =>
      ["00.00", "00.50", "04.00", "05.00"].filter(
        (second) => screen.queryByText(`${second}秒の投稿`) !== null,
      );
    let frameTime = 0;
    const advance = async (milliseconds: number) => {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(milliseconds);
      });
      act(() => scheduledFrame?.((frameTime += milliseconds)));
    };

    // 5秒ぶんの投稿を3秒へ詰めるため、0.5秒後の投稿は0.3秒後、4秒後の投稿は2.4秒後に流れる。
    await advance(0);
    expect(shown()).toEqual(["00.00", "05.00"]);
    await advance(300);
    expect(shown()).toEqual(["00.00", "00.50", "05.00"]);
    await advance(2_000);
    expect(shown()).toEqual(["00.00", "00.50", "05.00"]);
    await advance(100);
    expect(shown()).toEqual(["00.00", "00.50", "04.00", "05.00"]);
  });

  it("表示専用の窓から配置を復元・保存せず、追従先の範囲で手動設定を上書きしない", async () => {
    const platform = createBrowserCommentOverlayPlatform();
    const load = vi.spyOn(platform, "loadGeometry");
    const save = vi.spyOn(platform, "saveGeometry");
    vi.spyOn(platform, "watchGeometry").mockImplementation(async (listener) => {
      listener({ x: 500, y: 100, width: 1000, height: 800 });
      return () => {};
    });
    await act(async () => {
      render(<OverlayApp eventBus={new MemoryCommentOverlayEventBus()} platform={platform} />);
    });
    expect(load).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
  });

  it("同じスレッドのresetでも前回のコメントを消し、再開後の同じ番号を受け入れる", async () => {
    const eventBus = new MemoryCommentOverlayEventBus();
    const platform = createBrowserCommentOverlayPlatform();

    render(<OverlayApp eventBus={eventBus} platform={platform} />);

    // 非同期subscribeが完了してからeventを投入し、Tauriの購読開始後の境界を再現する。
    await act(async () => {
      await Promise.resolve();
    });
    await act(async () => {
      await eventBus.publish({
        version: 1,
        type: "batch",
        batch: {
          threadUrl: THREAD_URL,
          comments: [oldComment],
          latestResponseNumber: 1,
        },
      });
    });
    await act(async () => {
      await Promise.resolve();
    });
    act(() => {
      scheduledFrame?.(0);
    });

    expect(screen.getByText("前回の実況")).toBeVisible();

    await act(async () => {
      await eventBus.publish({
        version: 1,
        type: "reset",
        batch: {
          threadUrl: THREAD_URL,
          comments: [],
          latestResponseNumber: 1,
        },
      });
    });

    expect(screen.queryByText("前回の実況")).not.toBeInTheDocument();

    await act(async () => {
      await eventBus.publish({
        version: 1,
        type: "batch",
        batch: {
          threadUrl: THREAD_URL,
          comments: [restartedComment],
          latestResponseNumber: 1,
        },
      });
    });
    act(() => {
      scheduledFrame?.(0);
    });

    expect(screen.getByText("再開後の実況")).toBeVisible();
  });

  it("次スレ移動のresetでは表示中の前スレコメントを残す", async () => {
    const eventBus = new MemoryCommentOverlayEventBus();
    const platform = createBrowserCommentOverlayPlatform();
    const nextThreadUrl = "https://example.test/live/2";

    render(<OverlayApp eventBus={eventBus} platform={platform} />);
    await act(async () => {
      await Promise.resolve();
      await eventBus.publish({
        version: 1,
        type: "batch",
        batch: {
          threadUrl: THREAD_URL,
          comments: [oldComment],
          latestResponseNumber: 1,
        },
      });
    });
    act(() => {
      scheduledFrame?.(0);
    });

    await act(async () => {
      await eventBus.publish({
        version: 1,
        type: "reset",
        preserveVisibleComments: true,
        batch: {
          threadUrl: nextThreadUrl,
          comments: [],
          latestResponseNumber: 1,
        },
      });
    });

    expect(screen.getByText("前回の実況")).toBeVisible();
  });

  it("通知コメントを即時に黄色枠で流す", async () => {
    const eventBus = new MemoryCommentOverlayEventBus();
    const platform = createBrowserCommentOverlayPlatform();

    render(<OverlayApp eventBus={eventBus} platform={platform} />);
    await act(async () => {
      await Promise.resolve();
      await eventBus.publish({
        version: 1,
        type: "system",
        threadUrl: THREAD_URL,
        comment: {
          responseNumber: 0,
          text: "次スレへ移動します",
          author: "ChLens",
          isSystem: true,
          systemId: "system-1",
          sourceThreadUrl: THREAD_URL,
        },
      });
    });
    act(() => {
      scheduledFrame?.(0);
    });

    const notification = screen.getByText("次スレへ移動します");
    expect(notification).toBeVisible();
    expect(notification).toHaveClass("comment-overlay-stage__comment--system");
  });

  it("過去実況のシークでは表示を保ち、移動前から遅れて届いたコメントは捨てる", async () => {
    const archiveReplayEventBus = new MemoryArchiveReplayOverlayEventBus();
    render(
      <OverlayApp
        archiveReplayEventBus={archiveReplayEventBus}
        eventBus={new MemoryCommentOverlayEventBus()}
        platform={createBrowserCommentOverlayPlatform()}
      />,
    );
    await act(async () => {
      await Promise.resolve();
    });
    await act(async () => {
      await archiveReplayEventBus.publish({ version: 1, type: "reset", sessionId: "seek-test" });
      await archiveReplayEventBus.publish({
        version: 1,
        type: "playback",
        sessionId: "seek-test",
        playing: true,
      });
      await archiveReplayEventBus.publish({
        version: 1,
        type: "comment",
        sessionId: "seek-test",
        comment: targetComment,
      });
    });
    act(() => scheduledFrame?.(0));
    const flowing = screen.getByText(targetComment.text);
    await act(async () => {
      await archiveReplayEventBus.publish({
        version: 1,
        type: "seek",
        sessionId: "seek-test",
        generation: 2,
      });
      await archiveReplayEventBus.publish({
        version: 1,
        type: "seek",
        sessionId: "seek-test",
        generation: 1,
      });
      await archiveReplayEventBus.publish({
        version: 1,
        type: "comment",
        sessionId: "seek-test",
        generation: 1,
        comment: { ...targetComment, responseNumber: 99, text: "古い位置のコメント" },
      });
      await archiveReplayEventBus.publish({
        version: 1,
        type: "comment",
        sessionId: "seek-test",
        generation: 2,
        comment: targetComment,
      });
      await archiveReplayEventBus.publish({
        version: 1,
        type: "comment",
        sessionId: "seek-test",
        generation: 2,
        comment: { ...targetComment, responseNumber: 100, text: "新しい位置のコメント" },
      });
    });
    act(() => scheduledFrame?.(100));
    expect(screen.getByText(targetComment.text)).toBe(flowing);
    expect(screen.getAllByText(targetComment.text)).toHaveLength(1);
    expect(screen.queryByText("古い位置のコメント")).not.toBeInTheDocument();
    expect(screen.getByText("新しい位置のコメント")).toBeInTheDocument();
  });

  it("過去実況eventはliveと分離し、再生停止時にOverlayの動きを止める", async () => {
    const eventBus = new MemoryCommentOverlayEventBus();
    const archiveReplayEventBus = new MemoryArchiveReplayOverlayEventBus();
    const platform = createBrowserCommentOverlayPlatform();

    render(
      <OverlayApp
        archiveReplayEventBus={archiveReplayEventBus}
        eventBus={eventBus}
        platform={platform}
      />,
    );
    await act(async () => {
      await Promise.resolve();
    });
    await act(async () => {
      await archiveReplayEventBus.publish({
        version: 1,
        type: "reset",
        sessionId: "replay-1",
      });
    });
    await act(async () => {
      await archiveReplayEventBus.publish({
        version: 1,
        type: "comment",
        sessionId: "replay-1",
        comment: {
          responseNumber: 1,
          text: "過去実況",
          author: "名無し",
        },
      });
    });
    await act(async () => {
      await archiveReplayEventBus.publish({
        version: 1,
        type: "playback",
        sessionId: "replay-1",
        playing: true,
      });
    });
    await act(async () => {
      await eventBus.publish({
        version: 1,
        type: "batch",
        batch: {
          threadUrl: THREAD_URL,
          comments: [oldComment],
          latestResponseNumber: 1,
        },
      });
    });
    await act(async () => {
      await Promise.resolve();
    });
    act(() => {
      scheduledFrame?.(0);
      scheduledFrame?.(0);
    });
    await act(async () => {
      await archiveReplayEventBus.publish({
        version: 1,
        type: "playback",
        sessionId: "replay-1",
        playing: false,
      });
    });

    const renderedComment = screen.getByText("過去実況");
    expect(renderedComment).toHaveStyle({ animationPlayState: "paused" });
    expect(screen.queryByText("前回の実況")).not.toBeInTheDocument();
    expect(screen.getByTestId("comment-overlay-stage")).toHaveAttribute(
      "data-collision-mode",
      "adaptive",
    );

    await act(async () => {
      await archiveReplayEventBus.publish({
        version: 1,
        type: "stop",
        sessionId: "replay-1",
      });
    });
    expect(screen.getByTestId("comment-overlay-stage")).toHaveAttribute(
      "data-collision-mode",
      "strict",
    );
  });

  it("通常実況の右クリックメニューから元レスへジャンプできる", async () => {
    const eventBus = new MemoryCommentOverlayEventBus();
    render(<OverlayApp eventBus={eventBus} platform={createBrowserCommentOverlayPlatform()} />);
    await act(async () => {
      await Promise.resolve();
      await eventBus.publish({
        version: 1,
        type: "batch",
        batch: {
          threadUrl: THREAD_URL,
          comments: [targetComment],
          latestResponseNumber: 1,
        },
      });
    });
    act(() => scheduledFrame?.(0));

    fireEvent.contextMenu(screen.getByText(targetComment.text));

    fireEvent.click(screen.getByRole("menuitem", { name: "このレスへジャンプ" }));

    expect(publishJump).toHaveBeenCalledWith({
      threadUrl: THREAD_URL,
      responseNumber: targetComment.responseNumber,
    });
  });

  it("過去実況の一時停止中も、再生終了後の通常実況でもジャンプできる", async () => {
    const eventBus = new MemoryCommentOverlayEventBus();
    const archiveReplayEventBus = new MemoryArchiveReplayOverlayEventBus();
    render(
      <OverlayApp
        eventBus={eventBus}
        archiveReplayEventBus={archiveReplayEventBus}
        platform={createBrowserCommentOverlayPlatform()}
      />,
    );
    await act(async () => {
      await Promise.resolve();
      await archiveReplayEventBus.publish({ version: 1, type: "reset", sessionId: "replay-1" });
      await archiveReplayEventBus.publish({
        version: 1,
        type: "comment",
        sessionId: "replay-1",
        comment: targetComment,
      });
      await archiveReplayEventBus.publish({
        version: 1,
        type: "playback",
        sessionId: "replay-1",
        playing: true,
      });
    });
    act(() => scheduledFrame?.(0));
    await act(async () => {
      await archiveReplayEventBus.publish({
        version: 1,
        type: "playback",
        sessionId: "replay-1",
        playing: false,
      });
    });

    fireEvent.contextMenu(screen.getByText(targetComment.text));
    fireEvent.click(screen.getByRole("menuitem", { name: "このレスへジャンプ" }));

    expect(publishJump).toHaveBeenCalledWith({
      threadUrl: THREAD_URL,
      responseNumber: targetComment.responseNumber,
    });

    await act(async () => {
      await archiveReplayEventBus.publish({ version: 1, type: "stop", sessionId: "replay-1" });
      await eventBus.publish({
        version: 1,
        type: "batch",
        batch: {
          threadUrl: THREAD_URL,
          comments: [targetComment],
          latestResponseNumber: 1,
        },
      });
    });
    act(() => scheduledFrame?.(0));
    fireEvent.contextMenu(screen.getByText(targetComment.text));

    expect(screen.getByRole("menuitem", { name: "このレスへジャンプ" })).toBeVisible();
  });

  it("実況開始時の設定をOverlayStageへ反映し、文字サイズはコード定数を使う", async () => {
    let resizeObserverConstructed = false;
    class ResizeObserverStub {
      constructor(_callback: ResizeObserverCallback) {
        resizeObserverConstructed = true;
      }
      observe() {}
      disconnect() {}
    }
    vi.stubGlobal("ResizeObserver", ResizeObserverStub);

    const eventBus = new MemoryCommentOverlayEventBus();
    const platform = createBrowserCommentOverlayPlatform();

    render(<OverlayApp eventBus={eventBus} platform={platform} />);
    await act(async () => {
      await Promise.resolve();
      await eventBus.publish({
        version: 1,
        type: "reset",
        settings: {
          durationSeconds: 4,
          commentOpacity: 0.5,
          imageOpacity: 0.7,
          maxQueueSize: 0,
        },
        batch: {
          threadUrl: THREAD_URL,
          comments: [],
          latestResponseNumber: 0,
        },
      });
      await eventBus.publish({
        version: 1,
        type: "batch",
        batch: {
          threadUrl: THREAD_URL,
          comments: [oldComment],
          latestResponseNumber: 1,
        },
      });
    });
    act(() => {
      scheduledFrame?.(0);
    });

    const renderedComment = screen.getByText("前回の実況");
    expect(renderedComment).toHaveStyle({
      fontSize: `${COMMENT_OVERLAY_FONT_SIZE}px`,
      opacity: "0.5",
      animationDuration: "4s",
    });
    // 変更理由: 透明度はOverlay全体ではなくコメントと画像へ別々に適用する。
    expect(screen.getByTestId("comment-overlay-window")).not.toHaveStyle({ opacity: "0.5" });
    // native geometryを明示する実機Overlayでは、DOM測定を使わず保存geometryを倍率へ使う。
    expect(resizeObserverConstructed).toBe(false);

    await act(async () => {
      await eventBus.publish({
        version: 1,
        type: "settings",
        settings: {
          durationSeconds: 4,
          commentOpacity: 0.4,
          imageOpacity: 0.6,
          maxQueueSize: 0,
        },
      });
    });

    expect(screen.getByText("前回の実況")).toHaveStyle({
      fontSize: `${COMMENT_OVERLAY_FONT_SIZE}px`,
      opacity: "0.4",
    });
  });

  it("画像用の余白を空けず、画面の下端までコメントのレーンに使う", async () => {
    const eventBus = new MemoryCommentOverlayEventBus();
    const platform = createBrowserCommentOverlayPlatform();
    render(<OverlayApp eventBus={eventBus} platform={platform} />);

    const laneHeight = calculateCommentLaneHeight(COMMENT_OVERLAY_FONT_SIZE);
    const laneCount = Math.floor(DEFAULT_COMMENT_OVERLAY_GEOMETRY.height / laneHeight);
    await act(async () => {
      await Promise.resolve();
      // 即時表示の通知を同時に流し、全レーンを1件ずつ埋める。
      for (let index = 1; index <= laneCount; index += 1) {
        await eventBus.publish({
          version: 1,
          type: "system",
          threadUrl: THREAD_URL,
          comment: {
            responseNumber: -index,
            text: `通知${index}`,
            author: "システム",
            isSystem: true,
          },
        });
      }
    });
    act(() => {
      scheduledFrame?.(0);
    });

    const lastComment = screen.getByText(`通知${laneCount}`).closest("[data-lane-index]");
    expect(lastComment).toHaveAttribute("data-lane-index", String(laneCount - 1));
    expect(lastComment).toHaveStyle({ top: `${(laneCount - 1) * laneHeight}px` });
  });

  it("大きさの変化で描画が落ちても、実況を入れ直さずに次のコメントから流す", async () => {
    vi.useFakeTimers({ toNotFake: ["requestAnimationFrame", "cancelAnimationFrame"] });
    vi.spyOn(console, "error").mockImplementation(() => {});
    const eventBus = new MemoryCommentOverlayEventBus();
    let changeGeometry: (geometry: CommentOverlayGeometry) => void = () => {};
    const platform = {
      ...createBrowserCommentOverlayPlatform(),
      watchGeometry: async (listener: (geometry: CommentOverlayGeometry) => void) => {
        changeGeometry = listener;
        return () => {};
      },
    };
    const publish = (comment: CommentCandidate) =>
      act(async () => {
        await Promise.resolve();
        await eventBus.publish({
          version: 1,
          type: "batch",
          batch: {
            threadUrl: THREAD_URL,
            comments: [comment],
            latestResponseNumber: comment.responseNumber,
          },
        });
      });
    render(<OverlayApp eventBus={eventBus} platform={platform} />);
    await publish(oldComment);
    act(() => scheduledFrame?.(0));
    expect(screen.getByText("前回の実況")).toBeVisible();

    vi.spyOn(CommentScheduler.prototype, "resizeLayout").mockImplementationOnce(() => {
      throw new TypeError("描画の失敗");
    });
    act(() => changeGeometry({ ...DEFAULT_COMMENT_OVERLAY_GEOMETRY, width: 640, height: 360 }));
    expect(screen.queryByTestId("comment-overlay-stage")).not.toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(OVERLAY_STAGE_RECOVERY_DELAY_MS);
    });
    await publish({ ...restartedComment, responseNumber: 2 });
    act(() => scheduledFrame?.(0));
    expect(screen.getByText("再開後の実況")).toBeVisible();
    expect(screen.queryByText("前回の実況")).not.toBeInTheDocument();
  });

  it("本流確定時は未表示の候補コメントだけをqueueから除外する", async () => {
    // beforeEachでspyしたrequestAnimationFrameを偽タイマーで上書きしない。
    // vmForksプールではjsdomのrequestAnimationFrameも偽装対象になり、描画フレームを手動で進められなくなるため。
    vi.useFakeTimers({ toNotFake: ["requestAnimationFrame", "cancelAnimationFrame"] });
    const eventBus = new MemoryCommentOverlayEventBus();
    const platform = createBrowserCommentOverlayPlatform();

    render(<OverlayApp eventBus={eventBus} platform={platform} />);
    await act(async () => {
      await Promise.resolve();
      await eventBus.publish({
        version: 1,
        type: "reset",
        batch: {
          threadUrl: THREAD_URL,
          comments: [],
          latestResponseNumber: 0,
        },
      });
      await eventBus.publish({
        version: 1,
        type: "batch",
        batch: {
          threadUrl: THREAD_URL,
          comments: [targetComment, candidateComment],
          latestResponseNumber: 1,
        },
      });
      await eventBus.publish({
        version: 1,
        type: "source-filter",
        threadUrl: THREAD_URL,
        keepSourceThreadUrl: THREAD_URL,
      });
    });

    act(() => {
      scheduledFrame?.(0);
    });
    expect(screen.getByText("本流スレの実況")).toBeVisible();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(screen.queryByText("候補スレの実況")).not.toBeInTheDocument();
  });
});

// 画像取得の依存から拡張 API を初期化しないよう、画面テストでは通信境界を差し替える。
vi.mock("src/app/platform", () => ({ platform: { http: { fetch: vi.fn() } } }));
