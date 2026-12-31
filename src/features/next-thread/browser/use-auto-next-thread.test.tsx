import "@testing-library/jest-dom/vitest";

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { resetMainstreamWatchStoreForTest } from "src/features/next-thread/browser/mainstream-watch-store";
import { useAutoNextThread } from "src/features/next-thread/browser/use-auto-next-thread";
import type { AutoNextThreadMode } from "src/features/next-thread/domain/next-thread-search";
import { container } from "src/service-container/index";
import type { IThread } from "src/service-container/interfaces";
import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from "vite-plus/test";

function createThread(
  overrides: Partial<IThread> & Pick<IThread, "title" | "url" | "resCount" | "createdAt">,
): IThread {
  return {
    title: overrides.title,
    url: overrides.url,
    resCount: overrides.resCount,
    createdAt: overrides.createdAt,
    ng: undefined,
    highlight: undefined,
    isNet: null,
    readState: undefined,
    threadNumber: overrides.threadNumber,
  };
}

function AutoNextThreadHarness({
  autoRefreshEnabled = true,
  featureEnabled = true,
  expired = false,
  responseCount = 1000,
  threadUrl = "https://example.com/test/read.cgi/live/1700000200/",
  threadTitle = "実況スレ Part.20",
  canAutoScroll = true,
  mode = "balanced",
  responseMessages = [],
  searchDurationSeconds,
  isLive = true,
  onFollowThread,
  onSearchExhausted,
  watchOpenedThread,
}: {
  autoRefreshEnabled?: boolean;
  featureEnabled?: boolean;
  expired?: boolean;
  responseCount?: number;
  threadUrl?: string;
  threadTitle?: string;
  canAutoScroll?: boolean;
  mode?: AutoNextThreadMode;
  responseMessages?: readonly string[];
  searchDurationSeconds?: number;
  isLive?: boolean;
  onFollowThread: (thread: Pick<IThread, "title" | "url">) => void;
  onSearchExhausted?: () => void;
  watchOpenedThread?: boolean;
}) {
  const { status, isCheckingMainstream, pendingMove, cancelPendingMove } = useAutoNextThread({
    autoRefreshEnabled,
    featureEnabled,
    threadUrl,
    threadTitle,
    responseCount,
    expired,
    mode,
    responseMessages,
    searchDurationSeconds,
    // 候補の判定テストは実況時と同じ即時移動を使い、確認待ち時間の検証は個別に行う。
    isLive,
    canAutoScroll,
    followThread: onFollowThread,
    onSearchExhausted,
    watchOpenedThread,
  });

  return (
    <>
      <output data-testid="status">{status}</output>
      <output data-testid="checking-mainstream">{String(isCheckingMainstream)}</output>
      <output data-testid="pending-kind">{pendingMove?.kind}</output>
      <button type="button" onClick={cancelPendingMove}>
        キャンセル
      </button>
    </>
  );
}

async function flushPromises(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
  });
}

describe("useAutoNextThread", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    resetMainstreamWatchStoreForTest();
    container.toast = {
      notify: vi.fn(),
      success: vi.fn(),
      error: vi.fn(),
      info: vi.fn(),
    };
    container.board = {
      getThreads: vi.fn().mockResolvedValue({ threads: [], message: null }),
      getCachedResCount: vi.fn(),
    };
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
    vi.useRealTimers();
  });

  it("標準判定では同じ候補を2回確認してから次スレへ移動する", async () => {
    const onFollowThread = vi.fn();
    const boardGetThreads = vi
      .fn()
      .mockResolvedValueOnce({
        threads: [
          createThread({
            title: "実況スレ Part.20",
            url: "https://example.com/test/read.cgi/live/1700000200/",
            resCount: 1000,
            createdAt: 1_700_000_200_000,
          }),
        ],
        message: null,
      })
      .mockResolvedValue({
        threads: [
          createThread({
            title: "実況スレ Part.20",
            url: "https://example.com/test/read.cgi/live/1700000200/",
            resCount: 1000,
            createdAt: 1_700_000_200_000,
          }),
          createThread({
            title: "実況スレ Part.21",
            url: "https://example.com/test/read.cgi/live/1700000201/",
            resCount: 24,
            createdAt: 1_700_000_201_000,
          }),
        ],
        message: null,
      });

    container.board = {
      getThreads: boardGetThreads,
      getCachedResCount: vi.fn(),
    };

    render(<AutoNextThreadHarness onFollowThread={onFollowThread} />);

    await flushPromises();
    expect(screen.getByTestId("status")).toHaveTextContent("searching");
    expect(boardGetThreads).toHaveBeenCalledTimes(1);

    await act(async () => {
      vi.advanceTimersByTime(3000);
    });
    await flushPromises();

    expect(boardGetThreads).toHaveBeenCalledTimes(2);
    expect(onFollowThread).not.toHaveBeenCalled();

    await act(async () => {
      vi.advanceTimersByTime(3000);
    });
    await flushPromises();

    expect(boardGetThreads).toHaveBeenCalledTimes(3);
    expect(onFollowThread).toHaveBeenCalledWith({
      title: "実況スレ Part.21",
      url: "https://example.com/test/read.cgi/live/1700000201/",
      resCount: 24,
      createdAt: 1_700_000_201_000,
      ng: undefined,
      highlight: undefined,
      isNet: null,
      readState: undefined,
      threadNumber: undefined,
    });
    // oxlint-disable-next-line unbound-method
    expect(container.toast.info).toHaveBeenCalledWith("次スレへ移動しました: 実況スレ Part.21");
  });

  it("標準の本流監視ではレス増加を2回確認してから移動する", async () => {
    const onFollowThread = vi.fn();
    const originalUrl = "https://example.com/test/read.cgi/live/1700000200/";
    const nextUrl = "https://example.com/test/read.cgi/live/1700000201/";
    const mainstreamUrl = "https://example.com/test/read.cgi/live/1700000202/";
    const originalThread = createThread({
      title: "実況スレ Part.20",
      url: originalUrl,
      resCount: 1000,
      createdAt: 1_700_000_200_000,
    });
    const nextThread = (resCount: number) =>
      createThread({
        title: "実況スレ Part.21",
        url: nextUrl,
        resCount,
        createdAt: 1_700_000_201_000,
      });
    const mainstreamThread = (resCount: number) =>
      createThread({
        title: "実況スレ Part.22",
        url: mainstreamUrl,
        resCount,
        createdAt: 1_700_000_202_000,
      });
    const boardGetThreads = vi
      .fn()
      .mockResolvedValueOnce({ threads: [originalThread], message: null })
      .mockResolvedValueOnce({ threads: [originalThread, nextThread(24)], message: null })
      .mockResolvedValueOnce({ threads: [originalThread, nextThread(24)], message: null })
      .mockResolvedValueOnce({ threads: [nextThread(24), mainstreamThread(20)], message: null })
      .mockResolvedValueOnce({ threads: [nextThread(25), mainstreamThread(35)], message: null })
      .mockResolvedValueOnce({ threads: [nextThread(26), mainstreamThread(50)], message: null });

    container.board = {
      getThreads: boardGetThreads,
      getCachedResCount: vi.fn(),
    };

    const view = render(<AutoNextThreadHarness onFollowThread={onFollowThread} />);

    await flushPromises();
    await act(async () => {
      vi.advanceTimersByTime(3000);
    });
    await flushPromises();
    await act(async () => {
      vi.advanceTimersByTime(3000);
    });
    await flushPromises();

    expect(onFollowThread).toHaveBeenCalledWith(expect.objectContaining({ url: nextUrl }));

    view.rerender(
      <AutoNextThreadHarness
        threadUrl={nextUrl}
        threadTitle="実況スレ Part.21"
        responseCount={24}
        onFollowThread={onFollowThread}
      />,
    );
    await flushPromises();

    await act(async () => {
      vi.advanceTimersByTime(10_000);
    });
    await flushPromises();
    expect(onFollowThread).toHaveBeenCalledTimes(1);

    await act(async () => {
      vi.advanceTimersByTime(5_000);
    });
    await flushPromises();
    expect(onFollowThread).toHaveBeenCalledTimes(1);

    await act(async () => {
      vi.advanceTimersByTime(5_000);
    });
    await flushPromises();
    expect(onFollowThread).toHaveBeenCalledTimes(1);

    await act(async () => {
      vi.advanceTimersByTime(5_000);
    });
    await flushPromises();
    expect(onFollowThread).toHaveBeenCalledWith(expect.objectContaining({ url: mainstreamUrl }));
  });

  it("次スレへ移って画面が作り直されても、本流監視を引き継いで本流へ移動する", async () => {
    const onFollowThread = vi.fn();
    const originalUrl = "https://example.com/test/read.cgi/live/1700000200/";
    const nextUrl = "https://example.com/test/read.cgi/live/1700000201/";
    const mainstreamUrl = "https://example.com/test/read.cgi/live/1700000202/";
    const originalThread = createThread({
      title: "実況スレ Part.20",
      url: originalUrl,
      resCount: 1000,
      createdAt: 1_700_000_200_000,
    });
    const nextThread = (resCount: number) =>
      createThread({
        title: "実況スレ Part.21",
        url: nextUrl,
        resCount,
        createdAt: 1_700_000_201_000,
      });
    const mainstreamThread = (resCount: number) =>
      createThread({
        title: "実況スレ Part.22",
        url: mainstreamUrl,
        resCount,
        createdAt: 1_700_000_202_000,
      });
    container.board = {
      getThreads: vi
        .fn()
        .mockResolvedValueOnce({ threads: [originalThread, nextThread(24)], message: null })
        .mockResolvedValueOnce({ threads: [originalThread, nextThread(24)], message: null })
        .mockResolvedValueOnce({ threads: [nextThread(24), mainstreamThread(20)], message: null })
        .mockResolvedValueOnce({ threads: [nextThread(25), mainstreamThread(35)], message: null })
        .mockResolvedValueOnce({ threads: [nextThread(26), mainstreamThread(50)], message: null }),
      getCachedResCount: vi.fn(),
    };

    const view = render(
      <AutoNextThreadHarness key={originalUrl} onFollowThread={onFollowThread} />,
    );
    await flushPromises();
    await act(async () => {
      vi.advanceTimersByTime(3000);
    });
    await flushPromises();
    expect(onFollowThread).toHaveBeenCalledWith(expect.objectContaining({ url: nextUrl }));

    // 実アプリでは移動でタブの履歴位置が変わり、スレ画面が作り直される。
    view.rerender(
      <AutoNextThreadHarness
        key={nextUrl}
        threadUrl={nextUrl}
        threadTitle="実況スレ Part.21"
        responseCount={24}
        onFollowThread={onFollowThread}
      />,
    );
    await flushPromises();
    expect(screen.getByTestId("status")).toHaveTextContent("watching");
    // 自動移動の直後は、候補が見つかる前でも確認中だと示す。
    expect(screen.getByTestId("checking-mainstream")).toHaveTextContent("true");

    for (let elapsed = 0; elapsed < 25_000; elapsed += 5_000) {
      await act(async () => {
        vi.advanceTimersByTime(5_000);
      });
      await flushPromises();
    }
    expect(onFollowThread).toHaveBeenLastCalledWith(
      expect.objectContaining({ url: mainstreamUrl }),
    );
  });

  it("標準判定でも本文で案内された次スレは待たずに移動する", async () => {
    const onFollowThread = vi.fn();
    const nextThreadUrl = "https://example.com/test/read.cgi/live/1700000201/";
    const boardGetThreads = vi.fn().mockResolvedValue({
      threads: [
        createThread({
          title: "試合終了後の緊急特番",
          url: nextThreadUrl,
          resCount: 24,
          createdAt: 1_700_000_201_000,
        }),
      ],
      message: null,
    });

    container.board = {
      getThreads: boardGetThreads,
      getCachedResCount: vi.fn(),
    };

    render(
      <AutoNextThreadHarness
        mode="balanced"
        responseMessages={[`次スレはこちら <a href="${nextThreadUrl}">${nextThreadUrl}</a>`]}
        onFollowThread={onFollowThread}
      />,
    );

    await flushPromises();

    expect(boardGetThreads).toHaveBeenCalledTimes(1);
    expect(onFollowThread).toHaveBeenCalledWith(expect.objectContaining({ url: nextThreadUrl }));
    expect(screen.getByTestId("status")).toHaveTextContent("watching");
  });

  it("600レスでdat落ちしても明示された次スレへ移動する", async () => {
    const onFollowThread = vi.fn();
    const nextThreadUrl = "https://example.com/test/read.cgi/live/1700000201/";
    const boardGetThreads = vi.fn().mockResolvedValue({
      threads: [
        createThread({
          title: "実況スレ Part.20",
          url: "https://example.com/test/read.cgi/live/1700000200/",
          resCount: 1000,
          createdAt: 1_700_000_200_000,
        }),
        createThread({
          title: "緊急避難先",
          url: nextThreadUrl,
          resCount: 24,
          createdAt: 1_700_000_201_000,
        }),
      ],
      message: null,
    });

    container.board = {
      getThreads: boardGetThreads,
      getCachedResCount: vi.fn(),
    };

    render(
      <AutoNextThreadHarness
        expired
        mode="balanced"
        responseCount={600}
        responseMessages={[`次スレはこちら <a href="${nextThreadUrl}">${nextThreadUrl}</a>`]}
        onFollowThread={onFollowThread}
      />,
    );

    await flushPromises();

    expect(screen.getByTestId("status")).toHaveTextContent("watching");
    expect(boardGetThreads).toHaveBeenCalledOnce();
    expect(onFollowThread).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ url: nextThreadUrl }),
    );
  });

  it.each(["機能解除", "自動更新解除"])(
    "%s後に遅れて返った板一覧では探索を再開しない",
    async (stopReason) => {
      const onFollowThread = vi.fn();
      const onSearchExhausted = vi.fn();
      const nextThreadUrl = "https://example.com/test/read.cgi/live/1700000201/";
      let resolveBoardRequest: ((value: { threads: IThread[]; message: null }) => void) | undefined;
      const boardGetThreads = vi.fn(
        () =>
          new Promise<{ threads: IThread[]; message: null }>((resolve) => {
            resolveBoardRequest = resolve;
          }),
      );
      container.board = {
        getThreads: boardGetThreads,
        getCachedResCount: vi.fn(),
      };

      const view = render(
        <AutoNextThreadHarness
          onFollowThread={onFollowThread}
          onSearchExhausted={onSearchExhausted}
        />,
      );
      await flushPromises();
      expect(boardGetThreads).toHaveBeenCalledOnce();

      view.rerender(
        <AutoNextThreadHarness
          featureEnabled={stopReason !== "機能解除"}
          autoRefreshEnabled={stopReason !== "自動更新解除"}
          expired
          responseCount={600}
          onFollowThread={onFollowThread}
          onSearchExhausted={onSearchExhausted}
        />,
      );

      resolveBoardRequest?.({
        threads: [
          createThread({
            title: "実況スレ Part.21",
            url: nextThreadUrl,
            resCount: 24,
            createdAt: 1_700_000_201_000,
          }),
        ],
        message: null,
      });
      await flushPromises();
      await act(async () => vi.advanceTimersByTimeAsync(30_000));

      expect(boardGetThreads).toHaveBeenCalledOnce();
      expect(screen.getByTestId("status")).toHaveTextContent("idle");
      expect(onFollowThread).not.toHaveBeenCalled();
      expect(onSearchExhausted).not.toHaveBeenCalled();
    },
  );

  it.each([
    { duration: 60, responseCount: 600 },
    { duration: 180, responseCount: 600 },
    { duration: 180, responseCount: 1000 },
  ])(
    "$responseCountレスのdat落ち後は最初の30秒を3秒ごと、その後は10秒ごとに探索し、$duration秒で終了する",
    async ({ duration, responseCount }) => {
      const onFollowThread = vi.fn();
      const onSearchExhausted = vi.fn();
      const boardGetThreads = vi.fn().mockResolvedValue({ threads: [], message: null });
      container.board = { getThreads: boardGetThreads, getCachedResCount: vi.fn() };
      const view = render(
        <AutoNextThreadHarness
          expired
          responseCount={responseCount}
          searchDurationSeconds={duration === 180 ? undefined : duration}
          onFollowThread={onFollowThread}
          onSearchExhausted={onSearchExhausted}
        />,
      );
      await flushPromises();
      await act(async () => vi.advanceTimersByTimeAsync(duration * 1000 - 1));
      expect(screen.getByTestId("status")).toHaveTextContent("searching");
      const expectedRequestCount = 11 + Math.floor((duration - 31) / 10);
      expect(boardGetThreads).toHaveBeenCalledTimes(expectedRequestCount);
      expect(onSearchExhausted).not.toHaveBeenCalled();

      await act(async () => vi.advanceTimersByTimeAsync(1));
      expect(screen.getByTestId("status")).toHaveTextContent("idle");
      expect(onSearchExhausted).toHaveBeenCalledOnce();
      // 期限後に開始を繰り返しても、同じ満了スレの探索は再起動しない。
      for (let attempt = 0; attempt < 10; attempt++) {
        view.rerender(
          <AutoNextThreadHarness
            expired
            responseCount={responseCount}
            autoRefreshEnabled={attempt % 2 === 1}
            onFollowThread={onFollowThread}
            onSearchExhausted={onSearchExhausted}
          />,
        );
      }
      await act(async () => vi.advanceTimersByTimeAsync(60_000));
      expect(boardGetThreads).toHaveBeenCalledTimes(expectedRequestCount);
      expect(onSearchExhausted).toHaveBeenCalledOnce();
      expect(onFollowThread).not.toHaveBeenCalled();
    },
  );

  it("600レスの取得中にdat落ちへ変わったときから探索期限を数える", async () => {
    const onFollowThread = vi.fn();
    const onSearchExhausted = vi.fn();
    const props = { responseCount: 600, onFollowThread, onSearchExhausted };
    // 変更理由: getThreads を IBoard のメソッドとして参照すると unbound-method に当たるため、モックを変数に持つ。
    const boardGetThreads = vi.fn().mockResolvedValue({ threads: [], message: null });
    container.board = { getThreads: boardGetThreads, getCachedResCount: vi.fn() };
    const view = render(<AutoNextThreadHarness {...props} />);
    await act(async () => vi.advanceTimersByTimeAsync(30_000));
    expect(boardGetThreads).not.toHaveBeenCalled();
    view.rerender(<AutoNextThreadHarness {...props} expired />);
    await flushPromises();
    expect(boardGetThreads).toHaveBeenCalledOnce();
    await act(async () => vi.advanceTimersByTimeAsync(179_999));
    expect(onSearchExhausted).not.toHaveBeenCalled();
    await act(async () => vi.advanceTimersByTimeAsync(1));
    expect(onSearchExhausted).toHaveBeenCalledOnce();
  });

  it("満了前は探索せず、1000到達後のdat落ちやON連打でも間隔と期限を維持する", async () => {
    const onFollowThread = vi.fn();
    const onSearchExhausted = vi.fn();
    const boardGetThreads = vi.fn().mockResolvedValue({ threads: [], message: null });
    container.board = { getThreads: boardGetThreads, getCachedResCount: vi.fn() };
    const props = { onFollowThread, onSearchExhausted, searchDurationSeconds: 60 };
    const view = render(<AutoNextThreadHarness {...props} responseCount={999} />);
    await act(async () => vi.advanceTimersByTimeAsync(10_000));
    expect(boardGetThreads).not.toHaveBeenCalled();
    view.rerender(<AutoNextThreadHarness {...props} />);
    await flushPromises();
    expect(boardGetThreads).toHaveBeenCalledOnce();

    for (let attempt = 0; attempt < 10; attempt++) {
      view.rerender(
        <AutoNextThreadHarness {...props} expired autoRefreshEnabled={attempt % 2 === 1} />,
      );
      await flushPromises();
    }
    expect(boardGetThreads).toHaveBeenCalledOnce();
    await act(async () => vi.advanceTimersByTimeAsync(30_000));
    // 設定や表示条件が変わっても、実行中の探索の期限を延ばさない。
    view.rerender(<AutoNextThreadHarness {...props} canAutoScroll={false} />);
    await act(async () => vi.advanceTimersByTimeAsync(10_000));
    view.rerender(
      <AutoNextThreadHarness {...props} searchDurationSeconds={600} mode="aggressive" />,
    );
    await act(async () => vi.advanceTimersByTimeAsync(20_000));
    expect(onSearchExhausted).toHaveBeenCalledOnce();
    expect(screen.getByTestId("status")).toHaveTextContent("idle");
    expect(onFollowThread).not.toHaveBeenCalled();
  });

  it.each(["読書位置", "OFF操作"])(
    "%sで探索を一時停止したままでも、元の期限で終了する",
    async (pauseReason) => {
      const boardGetThreads = vi.fn().mockResolvedValue({ threads: [], message: null });
      container.board = { getThreads: boardGetThreads, getCachedResCount: vi.fn() };
      const onSearchExhausted = vi.fn();
      const onFollowThread = vi.fn();
      const props = { onSearchExhausted, onFollowThread, searchDurationSeconds: 60 };
      const view = render(<AutoNextThreadHarness {...props} />);
      await act(async () => vi.advanceTimersByTimeAsync(10_000));
      const requestCount = boardGetThreads.mock.calls.length;
      view.rerender(
        <AutoNextThreadHarness
          {...props}
          canAutoScroll={pauseReason !== "読書位置"}
          autoRefreshEnabled={pauseReason !== "OFF操作"}
        />,
      );
      await act(async () => vi.advanceTimersByTimeAsync(50_000));
      expect(onSearchExhausted).toHaveBeenCalledOnce();
      expect(screen.getByTestId("status")).toHaveTextContent("idle");
      expect(boardGetThreads).toHaveBeenCalledTimes(requestCount);
      view.rerender(<AutoNextThreadHarness {...props} />);
      await act(async () => vi.advanceTimersByTimeAsync(10_000));
      expect(boardGetThreads).toHaveBeenCalledTimes(requestCount);
      expect(onSearchExhausted).toHaveBeenCalledOnce();
    },
  );

  it("取得待ちの開始連打でリクエストを重ねず、期限後に返る候補でも移動しない", async () => {
    let resolveRequest: ((result: { threads: IThread[]; message: null }) => void) | undefined;
    const boardGetThreads = vi.fn(
      () =>
        new Promise<{ threads: IThread[]; message: null }>((resolve) => {
          resolveRequest = resolve;
        }),
    );
    container.board = { getThreads: boardGetThreads, getCachedResCount: vi.fn() };
    const onFollowThread = vi.fn();
    const onSearchExhausted = vi.fn();
    const props = {
      onFollowThread,
      onSearchExhausted,
      searchDurationSeconds: 60,
      mode: "aggressive" as const,
    };
    const view = render(<AutoNextThreadHarness {...props} />);
    for (let attempt = 0; attempt < 20; attempt++) {
      view.rerender(<AutoNextThreadHarness {...props} autoRefreshEnabled={attempt % 2 === 1} />);
    }
    expect(boardGetThreads).toHaveBeenCalledOnce();
    await act(async () => vi.advanceTimersByTimeAsync(60_000));
    expect(onSearchExhausted).toHaveBeenCalledOnce();
    expect(screen.getByTestId("status")).toHaveTextContent("idle");
    resolveRequest?.({
      threads: [
        createThread({
          title: "実況スレ Part.21",
          url: "https://example.com/test/read.cgi/live/1700000201/",
          resCount: 20,
          createdAt: 1_700_000_201_000,
        }),
      ],
      message: null,
    });
    await flushPromises();
    await act(async () => vi.advanceTimersByTimeAsync(10_000));
    expect(boardGetThreads).toHaveBeenCalledOnce();
    expect(onFollowThread).not.toHaveBeenCalled();
  });

  it("候補が期限内に見つかれば探索を終え、確認待ち中に探索期限で停止しない", async () => {
    const boardGetThreads = vi.fn().mockResolvedValue({
      threads: [
        createThread({
          title: "実況スレ Part.21",
          url: "https://example.com/test/read.cgi/live/1700000201/",
          resCount: 20,
          createdAt: 1_700_000_201_000,
        }),
      ],
      message: null,
    });
    container.board = { getThreads: boardGetThreads, getCachedResCount: vi.fn() };
    const onFollowThread = vi.fn();
    const onSearchExhausted = vi.fn();
    render(
      <AutoNextThreadHarness
        mode="aggressive"
        isLive={false}
        searchDurationSeconds={60}
        onFollowThread={onFollowThread}
        onSearchExhausted={onSearchExhausted}
      />,
    );
    await flushPromises();
    expect(screen.getByTestId("status")).toHaveTextContent("confirming");
    expect(onFollowThread).not.toHaveBeenCalled();
    await act(async () => vi.advanceTimersByTimeAsync(5000));
    expect(onFollowThread).toHaveBeenCalledOnce();
    await act(async () => vi.advanceTimersByTimeAsync(60_000));
    expect(boardGetThreads).toHaveBeenCalledOnce();
    expect(onSearchExhausted).not.toHaveBeenCalled();
  });

  it.each<AutoNextThreadMode>(["balanced", "aggressive"])(
    "次スレがまだ立っていなければ、伸びている同じ番号のスレへ移動する: %s",
    async (mode) => {
      const splitUrl = "https://example.com/test/read.cgi/live/1700000199/";
      let resCount = 100;
      container.board = {
        getThreads: vi.fn(async () => {
          resCount += 10;
          return {
            threads: [
              createThread({
                title: "実況スレ Part.20【別館】",
                url: splitUrl,
                resCount,
                createdAt: 1_700_000_199_000,
              }),
            ],
            message: null,
          };
        }),
        getCachedResCount: vi.fn(),
      };
      const onFollowThread = vi.fn();
      render(<AutoNextThreadHarness mode={mode} onFollowThread={onFollowThread} />);
      await flushPromises();
      // 1回目の取得だけでは、伸びているのか止まっているのか区別できない。
      expect(onFollowThread).not.toHaveBeenCalled();

      await act(async () => vi.advanceTimersByTimeAsync(3_000));
      expect(onFollowThread).toHaveBeenCalledWith(expect.objectContaining({ url: splitUrl }));
      // oxlint-disable-next-line unbound-method
      expect(container.toast.info).toHaveBeenCalledWith(
        "伸びているスレへ移動しました: 実況スレ Part.20【別館】",
      );
    },
  );

  it("機能が無効な間は検索を開始しない", async () => {
    const onFollowThread = vi.fn();
    const boardGetThreads = vi.fn();

    container.board = {
      getThreads: boardGetThreads,
      getCachedResCount: vi.fn(),
    };

    render(<AutoNextThreadHarness featureEnabled={false} onFollowThread={onFollowThread} />);

    await flushPromises();

    expect(screen.getByTestId("status")).toHaveTextContent("idle");
    expect(boardGetThreads).not.toHaveBeenCalled();
    expect(onFollowThread).not.toHaveBeenCalled();
  });

  // スコア判定が正しくても、実際の探索では確認回数や非同期応答によって誤移動し得るため別に検証する。
  it.each([
    { mode: "balanced" as const, confirmations: 2 },
    { mode: "aggressive" as const, confirmations: 1 },
  ])("$modeでは同じ候補を$confirmations回確認して移動する", async ({ mode, confirmations }) => {
    const candidate = createThread({
      title: "架空の月面探検隊 ★2",
      url: "https://example.com/test/read.cgi/live/1700000201/",
      resCount: 20,
      createdAt: 1_700_000_201_000,
    });
    const getThreads = vi.fn().mockResolvedValue({ threads: [candidate], message: null });
    container.board = { getThreads, getCachedResCount: vi.fn() };
    const onFollowThread = vi.fn();
    render(
      <AutoNextThreadHarness
        mode={mode}
        threadTitle="架空の月面探検隊 ★1"
        onFollowThread={onFollowThread}
      />,
    );
    await flushPromises();
    for (let confirmation = 1; confirmation < confirmations; confirmation++) {
      expect(onFollowThread).not.toHaveBeenCalled();
      await act(async () => vi.advanceTimersByTimeAsync(3000));
    }
    expect(getThreads).toHaveBeenCalledTimes(confirmations);
    expect(onFollowThread).toHaveBeenCalledOnce();
    expect(onFollowThread).toHaveBeenCalledWith(expect.objectContaining({ url: candidate.url }));
  });

  it.each(["入れ替わる", "消える"])(
    "標準判定では途中で候補が%sと確認回数を引き継がない",
    async (change) => {
      const first = createThread({
        title: "架空の月面探検隊 ★2",
        url: "https://example.com/test/read.cgi/live/1700000201/",
        resCount: 20,
        createdAt: 1_700_000_201_000,
      });
      const second = { ...first, url: "https://example.com/test/read.cgi/live/1700000202/" };
      const expected = change === "入れ替わる" ? second : first;
      const getThreads = vi
        .fn()
        .mockResolvedValueOnce({ threads: [first], message: null })
        .mockResolvedValueOnce({ threads: change === "入れ替わる" ? [second] : [], message: null })
        .mockResolvedValue({ threads: [expected], message: null });
      container.board = { getThreads, getCachedResCount: vi.fn() };
      const onFollowThread = vi.fn();
      render(
        <AutoNextThreadHarness threadTitle="架空の月面探検隊 ★1" onFollowThread={onFollowThread} />,
      );
      await flushPromises();
      const requestsBeforeMove = change === "入れ替わる" ? 2 : 3;
      for (let request = 1; request < requestsBeforeMove; request++) {
        await act(async () => vi.advanceTimersByTimeAsync(3000));
        expect(onFollowThread).not.toHaveBeenCalled();
      }
      await act(async () => vi.advanceTimersByTimeAsync(3000));
      expect(onFollowThread).toHaveBeenCalledOnce();
      expect(onFollowThread).toHaveBeenCalledWith(expect.objectContaining({ url: expected.url }));
    },
  );

  it.each(["スレ変更", "画面破棄"])("取得待ち中の%s後に古い結果で移動しない", async (change) => {
    let resolveRequest: ((result: { threads: IThread[]; message: null }) => void) | undefined;
    const getThreads = vi.fn(
      () =>
        new Promise<{ threads: IThread[]; message: null }>((resolve) => {
          resolveRequest = resolve;
        }),
    );
    container.board = { getThreads, getCachedResCount: vi.fn() };
    const onFollowThread = vi.fn();
    const view = render(
      <AutoNextThreadHarness mode="aggressive" onFollowThread={onFollowThread} />,
    );
    if (change === "スレ変更") {
      view.rerender(
        <AutoNextThreadHarness
          mode="aggressive"
          threadUrl="https://example.com/test/read.cgi/live/1700000300/"
          responseCount={10}
          onFollowThread={onFollowThread}
        />,
      );
    } else {
      view.unmount();
    }
    resolveRequest?.({
      threads: [
        createThread({
          title: "実況スレ Part.21",
          url: "https://example.com/test/read.cgi/live/1700000201/",
          resCount: 20,
          createdAt: 1_700_000_201_000,
        }),
      ],
      message: null,
    });
    await flushPromises();
    await act(async () => vi.advanceTimersByTimeAsync(5000));
    expect(onFollowThread).not.toHaveBeenCalled();
    expect(getThreads).toHaveBeenCalledOnce();
  });

  it("確認待ち中に上のレスを読みに戻ったら自動移動せず、追従位置で再開する", async () => {
    const candidate = createThread({
      title: "架空の月面探検隊 ★2",
      url: "https://example.com/test/read.cgi/live/1700000201/",
      resCount: 20,
      createdAt: 1_700_000_201_000,
    });
    container.board = {
      getThreads: vi.fn().mockResolvedValue({ threads: [candidate], message: null }),
      getCachedResCount: vi.fn(),
    };
    const onFollowThread = vi.fn();
    const props = {
      mode: "aggressive" as const,
      isLive: false,
      threadTitle: "架空の月面探検隊 ★1",
      onFollowThread,
    };
    const view = render(<AutoNextThreadHarness {...props} />);
    await flushPromises();
    expect(screen.getByTestId("status")).toHaveTextContent("confirming");
    view.rerender(<AutoNextThreadHarness {...props} canAutoScroll={false} />);
    await act(async () => vi.advanceTimersByTimeAsync(10_000));
    expect(onFollowThread).not.toHaveBeenCalled();
    view.rerender(<AutoNextThreadHarness {...props} canAutoScroll />);
    await act(async () => vi.advanceTimersByTimeAsync(5000));
    expect(onFollowThread).toHaveBeenCalledOnce();
  });

  describe("自分で開いたスレの本流監視", () => {
    const openedUrl = "https://example.com/test/read.cgi/live/1700000201/";
    // 本流のほうが先に立っていても移れることを確かめるため、開いたスレより古くする。
    const mainstreamUrl = "https://example.com/test/read.cgi/live/1700000200/";
    let getThreads: Mock<typeof container.board.getThreads>;

    beforeEach(() => {
      let fetchCount = 0;
      getThreads = vi.fn(async () => {
        fetchCount += 1;
        return {
          threads: [
            createThread({
              title: "実況スレ Part.21",
              url: openedUrl,
              resCount: 20 + fetchCount,
              createdAt: 1_700_000_201_000,
            }),
            createThread({
              title: "実況スレ Part.21",
              url: mainstreamUrl,
              resCount: 40 + fetchCount * 15,
              createdAt: 1_700_000_200_000,
            }),
          ],
          message: null,
        };
      });
      container.board = { getThreads, getCachedResCount: vi.fn() };
    });

    function createProps() {
      return {
        threadUrl: openedUrl,
        // 開いた直後でページ名が未取得でも、板一覧の題名で判定する。
        threadTitle: "",
        responseCount: 20,
        isLive: false,
        watchOpenedThread: true,
        onFollowThread: vi.fn(),
      };
    }

    async function advance(ms: number): Promise<void> {
      for (let elapsed = 0; elapsed < ms; elapsed += 1_000) {
        await act(async () => vi.advanceTimersByTimeAsync(1_000));
      }
    }

    it("自動更新がONなら監視を始め、5秒の確認後に本流へ移動する", async () => {
      const props = createProps();
      render(<AutoNextThreadHarness {...props} />);
      expect(screen.getByTestId("status")).toHaveTextContent("watching");
      await advance(14_000);
      expect(getThreads).not.toHaveBeenCalled();

      await advance(11_000);
      expect(screen.getByTestId("pending-kind")).toHaveTextContent("mainstream");
      expect(props.onFollowThread).not.toHaveBeenCalled();

      await advance(6_000);
      expect(props.onFollowThread).toHaveBeenCalledOnce();
      expect(props.onFollowThread).toHaveBeenCalledWith(
        expect.objectContaining({ url: mainstreamUrl }),
      );
      // oxlint-disable-next-line unbound-method
      expect(container.toast.info).toHaveBeenCalledWith("本流スレへ移動しました: 実況スレ Part.21");
    });

    it("裏で監視しているだけの間は示さず、勢いのあるスレを見つけて確かめる間だけ確認中とする", async () => {
      render(<AutoNextThreadHarness {...createProps()} />);
      // 15秒待ってから板一覧を2回取得し、増え方を比べて初めて候補が見つかる。
      await advance(19_000);
      expect(getThreads).toHaveBeenCalledOnce();
      expect(screen.getByTestId("status")).toHaveTextContent("watching");
      expect(screen.getByTestId("checking-mainstream")).toHaveTextContent("false");

      await advance(2_000);
      expect(getThreads).toHaveBeenCalledTimes(2);
      expect(screen.getByTestId("checking-mainstream")).toHaveTextContent("true");

      await advance(5_000);
      expect(screen.getByTestId("status")).toHaveTextContent("confirming");
      expect(screen.getByTestId("checking-mainstream")).toHaveTextContent("false");
    });

    it("見つけた候補の勢いが落ちたら、確認中の表示をやめる", async () => {
      render(<AutoNextThreadHarness {...createProps()} />);
      await advance(21_000);
      expect(screen.getByTestId("checking-mainstream")).toHaveTextContent("true");

      getThreads.mockResolvedValue({ threads: [], message: null });
      await advance(5_000);
      expect(screen.getByTestId("status")).toHaveTextContent("watching");
      expect(screen.getByTestId("checking-mainstream")).toHaveTextContent("false");
    });

    it("板一覧の取得が待たされていても、75秒で監視を終える", async () => {
      const props = createProps();
      render(<AutoNextThreadHarness {...props} />);
      await advance(21_000);
      expect(screen.getByTestId("checking-mainstream")).toHaveTextContent("true");
      const boardUrl = "https://example.com/live/";
      const latest = await container.board.getThreads(boardUrl);
      let resolveThreads: ((value: typeof latest) => void) | undefined;
      getThreads.mockImplementation(
        () =>
          new Promise((resolve) => {
            resolveThreads = resolve;
          }),
      );

      await advance(53_000);
      expect(screen.getByTestId("status")).toHaveTextContent("watching");
      await advance(1_000);
      expect(screen.getByTestId("status")).toHaveTextContent("idle");
      expect(screen.getByTestId("checking-mainstream")).toHaveTextContent("false");

      // 期限の後に届いた結果では、移動の確認を出さない。
      await act(async () => resolveThreads?.(latest));
      expect(screen.getByTestId("status")).toHaveTextContent("idle");
      expect(props.onFollowThread).not.toHaveBeenCalled();
    });

    it("実況中は確認を待たずに本流へ移動する", async () => {
      const props = createProps();
      render(<AutoNextThreadHarness {...props} isLive />);
      await advance(25_000);
      expect(props.onFollowThread).toHaveBeenCalledOnce();
    });

    it("キャンセルしたスレでは、自動更新を入れ直しても再び提案しない", async () => {
      const props = createProps();
      const view = render(<AutoNextThreadHarness {...props} />);
      await advance(25_000);
      fireEvent.click(screen.getByRole("button", { name: "キャンセル" }));
      expect(screen.getByTestId("status")).toHaveTextContent("idle");
      const requestCount = getThreads.mock.calls.length;

      view.rerender(
        <AutoNextThreadHarness {...props} autoRefreshEnabled={false} watchOpenedThread={false} />,
      );
      view.rerender(<AutoNextThreadHarness {...props} />);
      await advance(80_000);
      expect(getThreads).toHaveBeenCalledTimes(requestCount);
      expect(props.onFollowThread).not.toHaveBeenCalled();
    });

    it("期限で監視を終え、タブの切り替えでは再開せず自動更新の入れ直しで再開する", async () => {
      getThreads.mockResolvedValue({ threads: [], message: null });
      const props = createProps();
      const view = render(<AutoNextThreadHarness {...props} />);
      await advance(80_000);
      expect(screen.getByTestId("status")).toHaveTextContent("idle");
      const requestCount = getThreads.mock.calls.length;
      expect(requestCount).toBeGreaterThan(0);

      view.rerender(<AutoNextThreadHarness {...props} autoRefreshEnabled={false} />);
      view.rerender(<AutoNextThreadHarness {...props} />);
      await advance(30_000);
      expect(getThreads).toHaveBeenCalledTimes(requestCount);

      view.rerender(
        <AutoNextThreadHarness {...props} autoRefreshEnabled={false} watchOpenedThread={false} />,
      );
      view.rerender(<AutoNextThreadHarness {...props} />);
      expect(screen.getByTestId("status")).toHaveTextContent("watching");
    });

    it("監視中にタブを切り替えても、最初の期限を延ばさず続きから監視する", async () => {
      getThreads.mockResolvedValue({ threads: [], message: null });
      const props = createProps();
      const view = render(<AutoNextThreadHarness {...props} />);
      await advance(30_000);
      view.rerender(<AutoNextThreadHarness {...props} autoRefreshEnabled={false} />);
      expect(screen.getByTestId("status")).toHaveTextContent("idle");
      await advance(20_000);
      view.rerender(<AutoNextThreadHarness {...props} />);
      expect(screen.getByTestId("status")).toHaveTextContent("watching");
      await advance(30_000);
      expect(screen.getByTestId("status")).toHaveTextContent("idle");
    });

    it("自動更新か自動次スレ移動がOFFなら監視しない", async () => {
      const props = createProps();
      const view = render(<AutoNextThreadHarness {...props} watchOpenedThread={false} />);
      await advance(30_000);
      view.rerender(<AutoNextThreadHarness {...props} featureEnabled={false} />);
      await advance(30_000);
      expect(getThreads).not.toHaveBeenCalled();
    });
  });

  describe("実況中の本流監視", () => {
    const currentUrl = "https://example.com/test/read.cgi/live/1700000201/";
    const splitUrl = "https://example.com/test/read.cgi/live/1700000200/";
    const START = 1_700_000_300_000;
    /** 1秒あたりのレス数。時刻ごとに変えて、人が別のスレへ移る様子を再現する。 */
    let currentRate: (elapsedSeconds: number) => number;
    let splitRate: (elapsedSeconds: number) => number;
    let getThreads: Mock<typeof container.board.getThreads>;

    const countAt = (rate: (elapsedSeconds: number) => number) => {
      const elapsedSeconds = Math.floor((Date.now() - START) / 1000);
      let count = 20;
      for (let second = 0; second < elapsedSeconds; second += 1) count += rate(second);
      return Math.floor(count);
    };

    beforeEach(() => {
      vi.setSystemTime(START);
      currentRate = () => 0.5;
      splitRate = () => 0.5;
      getThreads = vi.fn(async () => ({
        threads: [
          createThread({
            title: "年末歌合戦 ★64【歌手A】",
            url: currentUrl,
            resCount: countAt(currentRate),
            createdAt: 1_700_000_201_000,
          }),
          createThread({
            title: "年末歌合戦 ★64【歌手B】",
            url: splitUrl,
            resCount: countAt(splitRate),
            createdAt: 1_700_000_200_000,
          }),
        ],
        message: null,
      }));
      container.board = { getThreads, getCachedResCount: vi.fn() };
    });

    const createProps = (threadUrl = currentUrl) => ({
      threadUrl,
      threadTitle: "年末歌合戦 ★64【歌手A】",
      responseCount: 20,
      watchOpenedThread: true,
      onFollowThread: vi.fn(),
    });

    const advance = (seconds: number) =>
      act(async () => vi.advanceTimersByTimeAsync(seconds * 1000));

    it.each<AutoNextThreadMode>(["balanced", "aggressive"])(
      "75秒を過ぎてから人が副題違いのスレへ移っても、追いかけて移動する: %s",
      async (mode) => {
        currentRate = (second) => (second < 300 ? 0.5 : 0);
        splitRate = (second) => (second < 300 ? 0.5 : 1);
        const props = createProps();
        render(<AutoNextThreadHarness {...props} mode={mode} />);
        await advance(290);
        expect(screen.getByTestId("status")).toHaveTextContent("watching");
        expect(screen.getByTestId("checking-mainstream")).toHaveTextContent("false");
        expect(props.onFollowThread).not.toHaveBeenCalled();

        await advance(50);
        expect(props.onFollowThread).toHaveBeenCalledOnce();
        expect(props.onFollowThread).toHaveBeenCalledWith(
          expect.objectContaining({ url: splitUrl }),
        );
      },
    );

    it("期限のあとは、少し勢いが違うだけのスレへは移動しない", async () => {
      splitRate = (second) => (second < 80 ? 0.5 : 1);
      const props = createProps();
      render(<AutoNextThreadHarness {...props} mode="aggressive" />);
      await advance(600);
      expect(props.onFollowThread).not.toHaveBeenCalled();
    });

    it("本流へ移ったあとも、移動先で監視を続ける", async () => {
      currentRate = (second) => (second < 200 ? 0 : 2);
      splitRate = (second) => (second < 200 ? 1 : 0);
      const props = createProps();
      const view = render(<AutoNextThreadHarness {...props} mode="aggressive" />);
      await advance(30);
      expect(props.onFollowThread).toHaveBeenLastCalledWith(
        expect.objectContaining({ url: splitUrl }),
      );

      // 実アプリでは移動でスレ画面が作り直される。
      const moved = createProps(splitUrl);
      view.rerender(<AutoNextThreadHarness key={splitUrl} {...moved} mode="aggressive" />);
      await advance(150);
      expect(moved.onFollowThread).not.toHaveBeenCalled();
      await advance(60);
      expect(moved.onFollowThread).toHaveBeenLastCalledWith(
        expect.objectContaining({ url: currentUrl }),
      );
    });

    it("実況をやめたら、期限を過ぎた監視を終える", async () => {
      const props = createProps();
      const view = render(<AutoNextThreadHarness {...props} />);
      await advance(100);
      expect(screen.getByTestId("status")).toHaveTextContent("watching");

      view.rerender(<AutoNextThreadHarness {...props} isLive={false} />);
      expect(screen.getByTestId("status")).toHaveTextContent("idle");
      const requestCount = getThreads.mock.calls.length;
      await advance(60);
      expect(getThreads).toHaveBeenCalledTimes(requestCount);
    });
  });

  it.each([
    { name: "伸びている同じ番号のスレがあれば、そちらへ", additions: 5, expected: "1700000199" },
    { name: "伸びているスレがなければ、次の番号へ", additions: 0, expected: "1700000201" },
  ])("次の番号のスレが放置されているとき、$name移動する", async ({ additions, expected }) => {
    let resCount = 300;
    container.board = {
      getThreads: vi.fn(async () => {
        resCount += additions;
        return {
          threads: [
            createThread({
              title: "実況スレ Part.21",
              url: "https://example.com/test/read.cgi/live/1700000201/",
              resCount: 7,
              createdAt: 1_700_000_201_000,
            }),
            createThread({
              title: "実況スレ Part.20【別館】",
              url: "https://example.com/test/read.cgi/live/1700000199/",
              resCount,
              createdAt: 1_700_000_199_000,
            }),
          ],
          message: null,
        };
      }),
      getCachedResCount: vi.fn(),
    };
    const onFollowThread = vi.fn();
    render(<AutoNextThreadHarness mode="aggressive" onFollowThread={onFollowThread} />);
    await flushPromises();
    expect(onFollowThread).not.toHaveBeenCalled();

    await act(async () => vi.advanceTimersByTimeAsync(3_000));
    expect(onFollowThread).toHaveBeenCalledOnce();
    expect(onFollowThread).toHaveBeenCalledWith(
      expect.objectContaining({ url: `https://example.com/test/read.cgi/live/${expected}/` }),
    );
  });

  it("固定タブから別タブへ次スレが開いても、移動先のタブで本流監視を続ける", async () => {
    const nextUrl = "https://example.com/test/read.cgi/live/1700000201/";
    container.board = {
      getThreads: vi.fn().mockResolvedValue({
        threads: [
          createThread({
            title: "実況スレ Part.21",
            url: nextUrl,
            resCount: 24,
            createdAt: 1_700_000_201_000,
          }),
        ],
        message: null,
      }),
      getCachedResCount: vi.fn(),
    };
    const onFollowThread = vi.fn();
    const source = (isActive: boolean) => (
      <AutoNextThreadHarness
        key="pinned"
        mode="aggressive"
        autoRefreshEnabled={isActive}
        watchOpenedThread
        onFollowThread={onFollowThread}
      />
    );
    const view = render(source(true));
    await flushPromises();
    expect(onFollowThread).toHaveBeenCalledWith(expect.objectContaining({ url: nextUrl }));

    // 固定タブは元のスレのまま裏に残り、次スレは新しいタブの画面として後から作られる。
    view.rerender(source(false));
    const opened = render(
      <AutoNextThreadHarness
        threadUrl={nextUrl}
        threadTitle="実況スレ Part.21"
        responseCount={24}
        isLive={false}
        watchOpenedThread
        onFollowThread={onFollowThread}
      />,
    );
    expect(opened.container.querySelector("[data-testid='status']")).toHaveTextContent("watching");
    await act(async () => vi.advanceTimersByTimeAsync(80_000));
    expect(opened.container.querySelector("[data-testid='status']")).toHaveTextContent("idle");
  });
});
