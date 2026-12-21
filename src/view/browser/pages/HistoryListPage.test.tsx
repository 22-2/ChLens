import "@testing-library/jest-dom/vitest";

import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import React from "react";
import { container } from "src/service-container";
import { toggleFilter } from "src/view/browser/extension/page-actions";
import { HistoryListPage } from "src/view/browser/pages/HistoryListPage";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const mockUseTabStore = vi.fn();
const virtualizedTableState = vi.hoisted(() => ({
  onEndReached: undefined as (() => void) | undefined,
}));

vi.mock("src/view/browser/state/tabs/use-tab-store", () => ({
  useTabStore: () => mockUseTabStore(),
  // useTabDispatch は dispatch のみを返す安定した関数。ページのフル状態購読回避後もdispatchが使える。
  useTabDispatch: () => vi.fn(),
  useTabViewState: () => ({ state: {}, update: vi.fn() }),
}));

vi.mock("src/view/browser/components/VirtualizedDataTable", () => ({
  VirtualizedDataTable: ({
    columns,
    rows,
    getRowKey,
    onEndReached,
  }: {
    columns: Array<{
      key: string;
      header: React.ReactNode;
      cell: (row: unknown) => React.ReactNode;
    }>;
    rows: unknown[];
    getRowKey: (row: unknown) => string;
    onEndReached?: () => void;
  }) => {
    virtualizedTableState.onEndReached = onEndReached;

    return (
      <div data-testid="virtualized-table">
        <div>
          {columns.map((column) => (
            <span key={column.key}>{column.header}</span>
          ))}
        </div>
        {rows.map((row) => (
          <div key={getRowKey(row)}>
            {columns.map((column) => (
              <span key={column.key}>{column.cell(row)}</span>
            ))}
          </div>
        ))}
      </div>
    );
  },
}));

interface HistoryService {
  get: (offset?: number, count?: number) => Promise<unknown[]>;
}

interface ReadStateService {
  getAll: () => Promise<unknown[]>;
}

type MessageListener = (data?: unknown) => void;

let messageListeners = new Map<string, Set<MessageListener>>();

function emitMessage(type: string, data?: unknown): void {
  const listeners = messageListeners.get(type);
  if (!listeners) {
    return;
  }

  for (const listener of listeners) {
    listener(data);
  }
}

function createHistoryItem(url: string, title: string, boardTitle: string, date: number) {
  return {
    url,
    title,
    boardTitle,
    date,
  };
}

function createReadStateItem(url: string, read: number, received: number) {
  return {
    url,
    read,
    received,
  };
}

describe("HistoryListPage", () => {
  const historyGet = vi.fn<HistoryService["get"]>();
  const readStateGetAll = vi.fn<ReadStateService["getAll"]>();
  const listLogs = vi.fn();
  const scanLogResponsesPage = vi.fn();
  const scanLogResponsesOf = vi.fn();
  const findLogUrlsByNormalizedText = vi.fn();

  afterEach(() => {
    cleanup();
  });

  beforeEach(() => {
    mockUseTabStore.mockReset();
    historyGet.mockReset();
    readStateGetAll.mockReset();
    listLogs.mockReset().mockResolvedValue([]);
    scanLogResponsesPage.mockReset().mockResolvedValue({ logs: [], nextOffset: 0, hasMore: false });
    scanLogResponsesOf.mockReset().mockResolvedValue([]);
    // 既定は絞り込みに対応しない保存先（通常のデータベース）で、全ログを調べる。
    findLogUrlsByNormalizedText.mockReset().mockResolvedValue(null);
    virtualizedTableState.onEndReached = undefined;
    messageListeners = new Map();

    mockUseTabStore.mockReturnValue({
      dispatch: vi.fn(),
      state: {
        tabs: [],
        selectedTabId: "tab-1",
        closedTabs: [],
      },
      viewPage: {
        type: "historyList",
        title: "閲覧履歴",
      },
    });

    // 画面は閲覧履歴と既読情報をサービスコンテナから読むため、テストで使う関数だけを差し替える。
    container.history = { get: historyGet } as unknown as typeof container.history;
    container.readState = { getAll: readStateGetAll } as unknown as typeof container.readState;
    container.threadLog = {
      listLogs,
      scanLogResponsesPage,
      scanLogResponsesOf,
      findLogUrlsByNormalizedText,
    } as unknown as typeof container.threadLog;

    container.message = {
      send: vi.fn(),
      on: vi.fn((type: string, listener: MessageListener) => {
        const listeners = messageListeners.get(type) ?? new Set();
        listeners.add(listener);
        messageListeners.set(type, listeners);
      }),
      off: vi.fn((type: string, listener: MessageListener) => {
        messageListeners.get(type)?.delete(listener);
      }),
    };

    readStateGetAll.mockResolvedValue([]);
  });

  it("旧履歴の date を閲覧日時として表示する", async () => {
    historyGet.mockResolvedValueOnce([
      createHistoryItem(
        "https://hayabusa.5ch.io/test/read.cgi/live/1/",
        "スレ1",
        "なんでも実況J",
        new Date(2026, 4, 3, 1, 2).getTime(),
      ),
    ]);
    readStateGetAll.mockResolvedValueOnce([
      createReadStateItem("https://*.5ch.io/test/read.cgi/live/1/", 4, 9),
    ]);

    render(<HistoryListPage tabId="tab-1" isActive={true} refreshKey={0} />);

    await screen.findByTestId("virtualized-table");

    expect(screen.getByText("2026/05/03 01:02")).toBeInTheDocument();
    expect(screen.getByText("5")).toBeInTheDocument();
    expect(historyGet).toHaveBeenCalledWith(undefined, 500);
    expect(readStateGetAll).toHaveBeenCalledTimes(1);
  });

  it("履歴と保存ログを統合し、同じスレは一行にする", async () => {
    const shared = "https://example.com/test/read.cgi/board/1/";
    historyGet.mockResolvedValue([createHistoryItem(shared, "履歴のタイトル", "板", 100)]);
    listLogs.mockResolvedValue([
      { url: "shared", threadUrl: shared, title: "保存済み", boardTitle: "板" },
      {
        url: "only",
        threadUrl: "https://example.com/test/read.cgi/board/2/",
        title: "ログのみ",
        boardTitle: "板",
      },
    ]);
    render(<HistoryListPage tabId="tab-1" isActive refreshKey={0} />);
    expect(await screen.findByText("履歴のタイトル")).toBeInTheDocument();
    expect(await screen.findByText("ログのみ")).toBeInTheDocument();
    expect(screen.queryByText("保存済み")).not.toBeInTheDocument();
  });

  it("異なるレスの本文条件を同じスレで検索し、本文未保存の履歴は除外する", async () => {
    const shared = "https://example.com/test/read.cgi/board/1/";
    historyGet.mockResolvedValue([
      createHistoryItem(shared, "ゲーム", "板", 100),
      createHistoryItem("https://example.com/test/read.cgi/board/2/", "未保存ゲーム", "板", 90),
    ]);
    listLogs.mockResolvedValue([
      { url: "shared", threadUrl: shared, title: "ゲーム", boardTitle: "板" },
    ]);
    scanLogResponsesPage.mockResolvedValue({
      logs: [
        {
          threadUrl: shared,
          responses: [
            { number: 1, text: "猫" },
            { number: 2, text: "犬" },
          ],
        },
      ],
      nextOffset: 1,
      hasMore: false,
    });
    render(<HistoryListPage tabId="tab-1" isActive refreshKey={0} />);
    await screen.findByText("ゲーム");
    act(() => {
      void toggleFilter(window, "tab-1");
    });
    fireEvent.change(screen.getByPlaceholderText("タイトル・板を検索（本文は content:）"), {
      target: { value: "ゲーム content:猫 content:犬" },
    });
    expect(await screen.findByText("レス1")).toBeInTheDocument();
    expect(screen.getAllByText("ゲーム")).toHaveLength(2);
    expect(screen.queryByText("未保存ゲーム")).not.toBeInTheDocument();
  });

  describe("本文に語を含むログを保存先で先に絞れるとき", () => {
    const catUrl = "https://example.com/test/read.cgi/board/1/";
    const dogUrl = "https://example.com/test/read.cgi/board/2/";

    function renderWithTwoLogs() {
      historyGet.mockResolvedValue([]);
      listLogs.mockResolvedValue([
        { url: "cat-key", threadUrl: catUrl, title: "猫のスレ", boardTitle: "板" },
        { url: "dog-key", threadUrl: dogUrl, title: "犬のスレ", boardTitle: "板" },
      ]);
      // 「猫」を含むのは猫のスレだけ。
      findLogUrlsByNormalizedText.mockResolvedValue(["cat-key"]);
      scanLogResponsesOf.mockResolvedValue([
        { threadUrl: catUrl, responses: [{ number: 1, text: "猫がいます" }] },
      ]);
      render(<HistoryListPage tabId="tab-1" isActive refreshKey={0} />);
    }

    async function search(query: string) {
      act(() => {
        void toggleFilter(window, "tab-1");
      });
      fireEvent.change(screen.getByPlaceholderText("タイトル・板を検索（本文は content:）"), {
        target: { value: query },
      });
    }

    it("語を含むログの本文だけを読み、含まないログは読まずに一致なしにする", async () => {
      renderWithTwoLogs();
      await screen.findByText("猫のスレ");
      await search("content:猫");

      expect(await screen.findByText("レス1")).toBeInTheDocument();
      expect(screen.queryByText("犬のスレ")).not.toBeInTheDocument();
      // 検索語は、保存先の全文と同じ正規化（全角半角・大小文字・かな）をしてから渡す。
      expect(findLogUrlsByNormalizedText).toHaveBeenCalledWith(["猫"]);
      expect(scanLogResponsesOf).toHaveBeenCalledWith([
        expect.objectContaining({ url: "cat-key", threadUrl: catUrl }),
      ]);
      expect(scanLogResponsesPage).not.toHaveBeenCalled();
    });

    it("否定検索では、語を含まないログが一致し、含むログは除外される", async () => {
      renderWithTwoLogs();
      await screen.findByText("猫のスレ");
      await search("!content:猫");

      expect(await screen.findByText("犬のスレ")).toBeInTheDocument();
      await waitFor(() => expect(screen.queryByText("猫のスレ")).not.toBeInTheDocument());
    });

    it("絞り込みに失敗したら、全ログを調べる検索へ戻す", async () => {
      renderWithTwoLogs();
      findLogUrlsByNormalizedText.mockRejectedValue(new Error("保存先の障害"));
      scanLogResponsesPage.mockResolvedValue({
        logs: [{ threadUrl: catUrl, responses: [{ number: 1, text: "猫がいます" }] }],
        nextOffset: 2,
        hasMore: false,
      });
      await screen.findByText("猫のスレ");
      await search("content:猫");

      expect(await screen.findByText("レス1")).toBeInTheDocument();
      expect(scanLogResponsesPage).toHaveBeenCalled();
    });
  });

  it("本文検索では一致したレスごとに一行を表示し、同じレスの複数一致はまとめる", async () => {
    const url = "https://example.com/test/read.cgi/board/1/";
    historyGet.mockResolvedValue([createHistoryItem(url, "対象スレ", "板", 100)]);
    listLogs.mockResolvedValue([
      { url: "shared", threadUrl: url, title: "対象スレ", boardTitle: "板" },
    ]);
    scanLogResponsesPage.mockResolvedValue({
      logs: [
        {
          threadUrl: url,
          responses: [
            { number: 1, text: "猫と猫" },
            { number: 2, text: "猫と犬" },
            { number: 3, text: "鳥" },
          ],
        },
      ],
      nextOffset: 1,
      hasMore: false,
    });
    render(<HistoryListPage tabId="tab-1" isActive refreshKey={0} />);
    await screen.findByText("対象スレ");
    act(() => {
      void toggleFilter(window, "tab-1");
    });
    fireEvent.change(screen.getByPlaceholderText("タイトル・板を検索（本文は content:）"), {
      target: { value: "content:猫" },
    });
    expect(await screen.findByText("レス1")).toBeInTheDocument();
    expect(screen.getByText("レス2")).toBeInTheDocument();
    expect(screen.queryByText("レス3")).not.toBeInTheDocument();
    expect(screen.getAllByText("対象スレ")).toHaveLength(2);
  });

  it("本文が保存されていないログを否定検索で一致させない", async () => {
    const url = "https://example.com/test/read.cgi/board/1/";
    historyGet.mockResolvedValue([createHistoryItem(url, "本文なし", "板", 100)]);
    listLogs.mockResolvedValue([
      { url: "shared", threadUrl: url, title: "本文なし", boardTitle: "板" },
    ]);
    scanLogResponsesPage.mockResolvedValue({
      logs: [{ threadUrl: url, responses: null }],
      nextOffset: 1,
      hasMore: false,
    });
    render(<HistoryListPage tabId="tab-1" isActive refreshKey={0} />);
    await screen.findByText("本文なし");
    act(() => {
      void toggleFilter(window, "tab-1");
    });
    fireEvent.change(screen.getByPlaceholderText("タイトル・板を検索（本文は content:）"), {
      target: { value: "!content:猫" },
    });
    await waitFor(() => expect(scanLogResponsesPage).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByText("本文なし")).not.toBeInTheDocument());
  });

  it("スクロール終端で次ページを読み込み、URL重複を除外する", async () => {
    const firstPage = Array.from({ length: 500 }, (_, index) =>
      createHistoryItem(
        "https://example.com/test/read.cgi/live/1/",
        index === 0 ? "スレ1" : `スレ1重複-${index}`,
        "板A",
        new Date(2026, 4, 3, 1, 2).getTime(),
      ),
    );

    historyGet
      .mockResolvedValueOnce(firstPage)
      .mockResolvedValueOnce([
        createHistoryItem(
          "https://example.com/test/read.cgi/live/1/",
          "スレ1(重複)",
          "板A",
          new Date(2026, 4, 3, 1, 3).getTime(),
        ),
        createHistoryItem(
          "https://example.com/test/read.cgi/live/2/",
          "スレ2",
          "板B",
          new Date(2026, 4, 3, 1, 4).getTime(),
        ),
      ]);

    render(<HistoryListPage tabId="tab-1" isActive={true} refreshKey={0} />);

    await screen.findByText("スレ1");

    await act(async () => {
      virtualizedTableState.onEndReached?.();
    });

    await waitFor(() => {
      expect(historyGet).toHaveBeenNthCalledWith(2, 500, 500);
    });

    expect(screen.getByText("スレ2")).toBeInTheDocument();
    expect(screen.getAllByText(/スレ1/)).toHaveLength(1);
  });

  it("連続入力中は直前の結果を保ち、入力が止まってから絞り込む", async () => {
    historyGet.mockResolvedValue([
      createHistoryItem("https://example.com/test/read.cgi/board/1/", "猫のスレ", "板", 100),
      createHistoryItem("https://example.com/test/read.cgi/board/2/", "犬のスレ", "板", 90),
    ]);
    render(<HistoryListPage tabId="tab-1" isActive refreshKey={0} />);
    await screen.findByText("犬のスレ");
    act(() => {
      void toggleFilter(window, "tab-1");
    });
    const input = screen.getByPlaceholderText("タイトル・板を検索（本文は content:）");
    fireEvent.change(input, { target: { value: "猫" } });
    fireEvent.change(input, { target: { value: "猫の" } });
    expect(input).toHaveValue("猫の");
    expect(screen.getByText("犬のスレ")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText("犬のスレ")).not.toBeInTheDocument());
    expect(screen.getByText("猫のスレ")).toBeInTheDocument();
  });

  it("履歴フィルターバーをメニューイベントで開閉できる", async () => {
    historyGet.mockResolvedValueOnce([
      createHistoryItem(
        "https://example.com/test/read.cgi/live/1/",
        "スレ1",
        "なんでも実況J",
        new Date(2026, 4, 3, 1, 2).getTime(),
      ),
    ]);

    render(<HistoryListPage tabId="tab-1" isActive={true} refreshKey={0} />);

    await screen.findByTestId("virtualized-table");
    expect(
      screen.queryByPlaceholderText("タイトル・板を検索（本文は content:）"),
    ).not.toBeInTheDocument();

    act(() => {
      toggleFilter(window, "tab-1");
    });

    const input = screen.getByPlaceholderText("タイトル・板を検索（本文は content:）");
    expect(input).toBeInTheDocument();

    fireEvent.change(input, { target: { value: "スレ1" } });
    fireEvent.click(screen.getByRole("button", { name: "✕" }));

    expect(
      screen.queryByPlaceholderText("タイトル・板を検索（本文は content:）"),
    ).not.toBeInTheDocument();

    act(() => {
      toggleFilter(window, "tab-1");
    });

    expect(screen.getByPlaceholderText("タイトル・板を検索（本文は content:）")).toHaveValue("");
  });

  it("history_updated 通知で一覧を再読込する", async () => {
    historyGet
      .mockResolvedValueOnce([
        createHistoryItem(
          "https://example.com/test/read.cgi/live/1/",
          "スレ1",
          "板A",
          new Date(2026, 4, 3, 1, 2).getTime(),
        ),
      ])
      .mockResolvedValueOnce([
        createHistoryItem(
          "https://example.com/test/read.cgi/live/2/",
          "スレ2",
          "板B",
          new Date(2026, 4, 3, 1, 3).getTime(),
        ),
      ]);

    render(<HistoryListPage tabId="tab-1" isActive={true} refreshKey={0} />);

    await screen.findByText("スレ1");

    act(() => {
      emitMessage("history_updated", { type: "added" });
    });

    await waitFor(() => {
      expect(historyGet).toHaveBeenNthCalledWith(2, undefined, 500);
    });

    expect(screen.getByText("スレ2")).toBeInTheDocument();
    expect(screen.queryByText("スレ1")).not.toBeInTheDocument();
  });

  it("履歴の読込中に届いたタイトル更新をまとめて再読込する", async () => {
    const url = "https://example.com/test/read.cgi/sample/123/";
    let resolveInitial!: (rows: unknown[]) => void;
    historyGet
      .mockReturnValueOnce(new Promise((resolve) => (resolveInitial = resolve)))
      .mockResolvedValueOnce([createHistoryItem(url, "過去ログのタイトル", "サンプル板", 100)]);
    render(<HistoryListPage tabId="tab-1" isActive={true} refreshKey={0} />);
    await waitFor(() => expect(historyGet).toHaveBeenCalledTimes(1));

    // 仮タイトルの読込が終わる前に削除・再保存の通知が届く順序を再現する。
    await act(async () => {
      emitMessage("history_updated", { type: "removed" });
      emitMessage("history_updated", { type: "added" });
      resolveInitial([createHistoryItem(url, url, "サンプル板", 100)]);
    });

    await screen.findByText("過去ログのタイトル");
    expect(historyGet).toHaveBeenCalledTimes(2);
    expect(screen.queryByText(url)).not.toBeInTheDocument();
  });

  it("読み直しに失敗しても表示中の行を残す", async () => {
    historyGet
      .mockResolvedValueOnce([
        createHistoryItem("https://example.com/test/read.cgi/live/1/", "スレ1", "板A", 100),
      ])
      .mockRejectedValueOnce(new Error("読み込みエラー"));

    render(<HistoryListPage tabId="tab-1" isActive={true} refreshKey={0} />);
    await screen.findByText("スレ1");

    await act(async () => {
      emitMessage("history_updated", { type: "added" });
    });

    // 以前は読み直しに失敗すると一覧を空にしていたため、読んでいた行ごと消えていた。
    expect(await screen.findByText("読み込みエラー")).toBeInTheDocument();
    expect(screen.getByText("スレ1")).toBeInTheDocument();
  });

  it("読み直しではスクロールで読み込んだ範囲まで読む", async () => {
    const firstPage = Array.from({ length: 500 }, (_, index) =>
      createHistoryItem(
        `https://example.com/test/read.cgi/live/${index}/`,
        `スレ${index}`,
        "板A",
        100,
      ),
    );
    const secondPage = [
      createHistoryItem("https://example.com/test/read.cgi/live/x/", "スレ末尾", "板A", 50),
    ];
    historyGet
      .mockResolvedValueOnce(firstPage)
      .mockResolvedValueOnce(secondPage)
      .mockResolvedValueOnce(firstPage)
      .mockResolvedValueOnce(secondPage);

    render(<HistoryListPage tabId="tab-1" isActive={true} refreshKey={0} />);
    await screen.findByText("スレ0");
    await act(async () => {
      virtualizedTableState.onEndReached?.();
    });
    await screen.findByText("スレ末尾");

    await act(async () => {
      emitMessage("history_updated", { type: "added" });
    });

    // 先頭ページだけ読み直すと、2ページ目まで見ていた利用者の一覧が縮んでしまう。
    await waitFor(() => expect(historyGet).toHaveBeenNthCalledWith(4, 500, 500));
    expect(historyGet).toHaveBeenNthCalledWith(3, undefined, 500);
    expect(screen.getByText("スレ末尾")).toBeInTheDocument();
  });

  it("非アクティブから再表示された時に一覧を再読込する", async () => {
    historyGet
      .mockResolvedValueOnce([
        createHistoryItem(
          "https://example.com/test/read.cgi/live/1/",
          "スレ1",
          "板A",
          new Date(2026, 4, 3, 1, 2).getTime(),
        ),
      ])
      .mockResolvedValueOnce([
        createHistoryItem(
          "https://example.com/test/read.cgi/live/2/",
          "スレ2",
          "板B",
          new Date(2026, 4, 3, 1, 3).getTime(),
        ),
      ]);

    const { rerender } = render(<HistoryListPage tabId="tab-1" isActive={false} refreshKey={0} />);

    await screen.findByText("スレ1");

    rerender(<HistoryListPage tabId="tab-1" isActive={true} refreshKey={0} />);

    await waitFor(() => {
      expect(historyGet).toHaveBeenNthCalledWith(2, undefined, 500);
    });

    expect(screen.getByText("スレ2")).toBeInTheDocument();
    expect(screen.queryByText("スレ1")).not.toBeInTheDocument();
  });

  it("保存ログの更新通知で本文検索を再走査する間も、前回の検索結果を表示し続ける", async () => {
    const shared = "https://example.com/test/read.cgi/board/1/";
    historyGet.mockResolvedValue([createHistoryItem(shared, "ゲーム", "板", 100)]);
    listLogs.mockResolvedValue([
      { url: "shared", threadUrl: shared, title: "ゲーム", boardTitle: "板" },
    ]);
    const scanResult = {
      logs: [{ threadUrl: shared, responses: [{ number: 1, text: "猫" }] }],
      nextOffset: 1,
      hasMore: false,
    };
    scanLogResponsesPage.mockResolvedValue(scanResult);
    render(<HistoryListPage tabId="tab-1" isActive refreshKey={0} />);
    await screen.findByText("ゲーム");
    act(() => {
      void toggleFilter(window, "tab-1");
    });
    fireEvent.change(screen.getByPlaceholderText("タイトル・板を検索（本文は content:）"), {
      target: { value: "content:猫" },
    });
    await screen.findByText("レス1");

    let releaseRescan!: () => void;
    const gate = new Promise<void>((resolve) => (releaseRescan = resolve));
    scanLogResponsesPage.mockClear();
    scanLogResponsesPage.mockImplementation(async () => {
      await gate;
      return scanResult;
    });
    await act(async () => {
      emitMessage("log_updated", { url: shared });
    });
    await waitFor(() => expect(scanLogResponsesPage).toHaveBeenCalled());

    // 再走査が終わるまで、検索結果が空へ戻って「検索し直し」に見えてはいけない。
    expect(screen.getByText("レス1")).toBeInTheDocument();
    await act(async () => {
      releaseRescan();
    });
    expect(screen.getByText("レス1")).toBeInTheDocument();
  });

  describe("追加読込済みの一覧を保ったままの再読込", () => {
    const threadUrl = (index: number) => `https://example.com/test/read.cgi/live/${index}/`;
    const firstPage = Array.from({ length: 500 }, (_, index) =>
      createHistoryItem(threadUrl(index + 1), `スレ${index + 1}`, "板A", 100),
    );
    const secondPage = [createHistoryItem(threadUrl(501), "追加読込スレ", "板B", 90)];
    const readPage = (offset?: number) => (offset === undefined ? firstPage : secondPage);

    async function renderWithAppendedPage(isActive: boolean) {
      historyGet.mockImplementation(async (offset) => readPage(offset));
      const view = render(<HistoryListPage tabId="tab-1" isActive={isActive} refreshKey={0} />);
      await screen.findByText("スレ1");
      await act(async () => {
        virtualizedTableState.onEndReached?.();
      });
      await screen.findByText("追加読込スレ");
      return view;
    }

    it("前面復帰時の再読込中も追加読込済みの行を表示し続け、完了後も失わない", async () => {
      const { rerender } = await renderWithAppendedPage(true);
      historyGet.mockClear();
      let releaseRefresh!: () => void;
      const gate = new Promise<void>((resolve) => (releaseRefresh = resolve));
      historyGet.mockImplementation(async (offset) => {
        await gate;
        return readPage(offset);
      });

      rerender(<HistoryListPage tabId="tab-1" isActive={false} refreshKey={0} />);
      rerender(<HistoryListPage tabId="tab-1" isActive={true} refreshKey={0} />);
      await waitFor(() => expect(historyGet).toHaveBeenCalled());

      // 再読込の完了を待つ間に、追加読込済みの行が先頭ページ分へ縮んではいけない。
      expect(screen.getByText("追加読込スレ")).toBeInTheDocument();

      await act(async () => {
        releaseRefresh();
      });
      await waitFor(() => expect(historyGet).toHaveBeenCalledTimes(2));
      // 読込済みの深さまで読み直すため、先頭ページに続けて追加ページも取得する。
      expect(historyGet).toHaveBeenNthCalledWith(1, undefined, 500);
      expect(historyGet).toHaveBeenNthCalledWith(2, 500, 500);
      expect(screen.getByText("追加読込スレ")).toBeInTheDocument();
      expect(screen.getByText("スレ1")).toBeInTheDocument();
    });

    it("history_updated 通知の再読込でも追加読込済みの行を失わない", async () => {
      await renderWithAppendedPage(true);
      historyGet.mockClear();

      await act(async () => {
        emitMessage("history_updated", { type: "added" });
      });

      await waitFor(() => expect(historyGet).toHaveBeenCalledTimes(2));
      expect(screen.getByText("追加読込スレ")).toBeInTheDocument();
    });

    it("非アクティブの間に届いた history_updated では読み直さず、再表示時に読み直す", async () => {
      historyGet.mockResolvedValue([createHistoryItem(threadUrl(1), "スレ1", "板A", 100)]);
      const { rerender } = render(
        <HistoryListPage tabId="tab-1" isActive={false} refreshKey={0} />,
      );
      await screen.findByText("スレ1");

      await act(async () => {
        emitMessage("history_updated", { type: "added" });
      });
      expect(historyGet).toHaveBeenCalledTimes(1);

      rerender(<HistoryListPage tabId="tab-1" isActive={true} refreshKey={0} />);
      await waitFor(() => expect(historyGet).toHaveBeenCalledTimes(2));
    });

    it("refreshKey が変わった明示的な更新では先頭ページから読み直す", async () => {
      const { rerender } = await renderWithAppendedPage(true);
      historyGet.mockClear();

      rerender(<HistoryListPage tabId="tab-1" isActive={true} refreshKey={1} />);

      await waitFor(() => expect(historyGet).toHaveBeenCalledTimes(1));
      expect(historyGet).toHaveBeenNthCalledWith(1, undefined, 500);
      await waitFor(() => expect(screen.queryByText("追加読込スレ")).not.toBeInTheDocument());
    });
  });

  it("refreshKey が変わった時に一覧を再読込する", async () => {
    historyGet
      .mockResolvedValueOnce([
        createHistoryItem(
          "https://example.com/test/read.cgi/live/1/",
          "スレ1",
          "板A",
          new Date(2026, 4, 3, 1, 2).getTime(),
        ),
      ])
      .mockResolvedValueOnce([
        createHistoryItem(
          "https://example.com/test/read.cgi/live/2/",
          "スレ2",
          "板B",
          new Date(2026, 4, 3, 1, 3).getTime(),
        ),
      ]);

    const { rerender } = render(<HistoryListPage tabId="tab-1" isActive={true} refreshKey={0} />);

    await screen.findByText("スレ1");

    rerender(<HistoryListPage tabId="tab-1" isActive={true} refreshKey={1} />);

    await waitFor(() => {
      expect(historyGet).toHaveBeenNthCalledWith(2, undefined, 500);
    });

    expect(screen.getByText("スレ2")).toBeInTheDocument();
    expect(screen.queryByText("スレ1")).not.toBeInTheDocument();
  });
});
