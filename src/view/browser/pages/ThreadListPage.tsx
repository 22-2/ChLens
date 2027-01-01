import React, { type RefObject, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { recordDebugEvent } from "src/app/debug/debug-log";
import { createLogger } from "src/app/logger";
import { isTauriAndroidBuild } from "src/app/platform/runtime";
import {
  readBookmarkStatus,
  useBookmarkRevision,
} from "src/features/bookmark/browser/use-bookmark-revision";
import { useNgStatus } from "src/features/ng/browser/use-ng-status";
import { ThreadTitleNgDialog } from "src/features/ng/ui/ThreadTitleNgDialog";
import { useTabCommandRunner } from "src/features/tabs/browser/use-tab-command-runner";
import { useTabViewRuntime } from "src/features/tabs/browser/use-tab-view-runtime";
import {
  useWheelPagination,
  WHEEL_THRESHOLD,
} from "src/features/thread/browser/useWheelPagination";
import { WheelScrollIndicator } from "src/features/thread/ui/WheelScrollIndicator";
import {
  buildDisplayThreads,
  buildThreadSections,
  countSearchMatchedThreads,
  countThreadListFlags,
  filterVisibleThreads,
  getThreadRowClassName,
  nextSortPreference,
} from "src/features/thread-list/ui/thread-list-display";
import { setThreadListLoadedAt } from "src/features/thread-list/ui/thread-list-loaded-at";
import {
  calcHeat,
  createHighlightDividerStyle,
  type DisplayThread,
  getThreadListCache,
  isSortColumn,
  isSortDirection,
  readThreadListSortPreference,
  setThreadListCache,
  THREAD_LIST_COLUMN_ORDER_STORAGE_KEY,
  THREAD_LIST_COLUMN_VISIBILITY_LOCKED_KEYS,
  THREAD_LIST_COLUMN_VISIBILITY_STORAGE_KEY,
  THREAD_LIST_COLUMNS,
  type ThreadListSortColumn,
  writeThreadListSortPreference,
} from "src/features/thread-list/ui/thread-list-shared";
import {
  getThreadListSnapshots,
  selectThreadListSnapshot,
  type ThreadListSnapshot,
  useSelectedThreadListSnapshot,
} from "src/features/thread-list/ui/thread-list-snapshots";
import { TAB_COMMAND_IDS } from "src/view/browser/commands/tab-command-runtime";
import { PullRefreshIndicator } from "src/view/browser/components/PullRefreshIndicator";
import { SearchBar } from "src/view/browser/components/SearchBar";
import { SimpleDataTable } from "src/view/browser/components/SimpleDataTable";
import {
  getThreadListPageCountKey,
  usePageCountStatus,
} from "src/view/browser/hooks/use-page-count-status";
import { useThreadListAutoRefresh } from "src/view/browser/pages/thread-list/use-thread-list-auto-refresh";
import { useThreadListBoardRecord } from "src/view/browser/pages/thread-list/use-thread-list-board-record";
import { useThreadListContextMenu } from "src/view/browser/pages/thread-list/use-thread-list-context-menu";
import { useThreadListData } from "src/view/browser/pages/thread-list/use-thread-list-data";
import { useThreadListReadStateSync } from "src/view/browser/pages/thread-list/use-thread-list-read-state-sync";
import { useThreadListViewState } from "src/view/browser/pages/thread-list/use-thread-list-view-state";
import { tabActions } from "src/view/browser/state/tabs/tab-store-actions";
import { useTabStore } from "src/view/browser/state/tabs/use-tab-store";
import { type Tab, type ThreadListPage as ThreadListPageType } from "src/view/browser/types";
import { ContextMenu } from "src/view/browser/ui/ContextMenu";
import { Spinner } from "src/view/browser/ui/Spinner";
import {
  setFilterToolbarOpen,
  setFilterToolbarPinned,
} from "src/view/browser/utils/filter-toolbar-open-state";
import { getManualRefreshScopeKey, runManualRefresh } from "src/view/browser/utils/manual-refresh";
import { ThreadListView } from "src/view/shared/ThreadListView";

const logger = createLogger("view/browser");

// 変更理由: 列見出しは並べ替えで続けて押すため、2回目の押下がダブルクリックの更新を兼ねていた。
// 見出しは文字を選択できず、選択中かどうかの判定でも防げない。メニューとダイアログは
// 画面上は一覧の外でもReactの子要素としてイベントが届くため、同じく除く。
const DOUBLE_CLICK_REFRESH_EXCLUDED_SELECTOR =
  "a, button, input, textarea, select, label, thead, .context-menu, [role='dialog']";

type RefreshTrigger = "doubleClick" | "wheel" | "pull" | "contextMenu";

// 既存のページ用ユーティリティの公開位置を維持しつつ、パネル側と同じ定義を共有する。
export {
  calcHeat,
  createHighlightDividerStyle,
  getThreadListCache,
  isSortColumn,
  isSortDirection,
  readThreadListSortPreference,
  setThreadListCache,
  THREAD_LIST_COLUMN_VISIBILITY_LOCKED_KEYS,
  THREAD_LIST_COLUMN_VISIBILITY_STORAGE_KEY,
  THREAD_LIST_COLUMNS,
  writeThreadListSortPreference,
};
export type {
  DisplayThread,
  ThreadListSortColumn,
  ThreadListSortDirection,
  ThreadListSortPreference,
} from "src/features/thread-list/ui/thread-list-shared";

interface Props {
  tabId: string;
  // ContentAreaから描画対象を明示して受け取り、別の表示ホストでもペインのactiveTabに依存しない。
  tab?: Tab;
  page: ThreadListPageType;
  refreshKey: number;
  isActive: boolean;
  isAutoRefreshEnabled?: boolean;
  scrollContainerRef?: RefObject<HTMLDivElement | null>;
}

export const ThreadListPage: React.FC<Props> = ({
  tabId,
  tab,
  page,
  refreshKey,
  isActive,
  isAutoRefreshEnabled = false,
  scrollContainerRef,
}) => {
  const { surface: viewSurface, dispatch, toast } = useTabViewRuntime(tabId);
  const { window: viewWindow, document: viewDocument } = viewSurface;
  const fallbackScrollContainerRef = useRef<HTMLDivElement>(null);
  const effectiveScrollContainerRef = scrollContainerRef ?? fallbackScrollContainerRef;
  const { viewTab } = useTabStore();
  const { visitedBoardRef, resolvedBoardTitlesRef } = useThreadListBoardRecord({
    tabId,
    page,
    isActive,
    dispatch,
  });
  const runTabCommand = useTabCommandRunner(tabId);
  const manualRefreshScopeKey = getManualRefreshScopeKey(tabId, page);
  const requestManualRefresh = useCallback(
    (trigger: RefreshTrigger) =>
      runManualRefresh(manualRefreshScopeKey, () => {
        // ボタン以外の操作は利用者が更新と気付きにくいため、どの操作で始まったかを残す。
        recordDebugEvent("thread-list", "一覧上の操作で更新を始めます", { trigger });
        runTabCommand(TAB_COMMAND_IDS.RELOAD);
      }),
    [manualRefreshScopeKey, runTabCommand],
  );
  const refreshFromContextMenu = useCallback(
    () => void requestManualRefresh("contextMenu"),
    [requestManualRefresh],
  );
  // 既存の直接利用者との互換性のため渡されたtabを残し、通常の描画経路ではそれを優先する。
  const navigationTab = tab ?? viewTab;
  const {
    sortPreference,
    setSortPreference,
    searchQuery,
    setSearchQuery,
    searchOptions,
    setSearchOptions,
  } = useThreadListViewState(tabId, page);
  const { isNgTemporarilyDisabled, setThreadListStats } = useNgStatus();
  const { setPageCount } = usePageCountStatus();
  const pageCountKey = getThreadListPageCountKey(tabId, page.boardUrl);
  const bookmarkRevision = useBookmarkRevision();
  const [snapshots, setSnapshots] = useState<ThreadListSnapshot[]>([]);
  const selectedSnapshot = useSelectedThreadListSnapshot(tabId);
  const [snapshotRevision, setSnapshotRevision] = useState(0);
  const onSnapshotSaved = useCallback(() => setSnapshotRevision((revision) => revision + 1), []);
  const autoRefreshRequestRef = useRef<{ boardUrl: string; refreshKey: number } | null>(null);
  const {
    threads: liveThreads,
    setThreads,
    loading,
    isAutoRefreshing,
    showRefreshOverlay,
    error,
    fetchThreads,
    lastLoadedAt,
  } = useThreadListData({
    boardUrl: page.boardUrl,
    refreshKey,
    manualRefreshScopeKey,
    autoRefreshRequestRef,
    onSnapshotSaved,
    visitedBoardRef,
    resolvedBoardTitlesRef,
  });
  const threads = selectedSnapshot?.threads ?? liveThreads;
  // 過去の履歴を表示中は、その一覧を読み込んだ時刻を出す。
  const loadedAt = selectedSnapshot?.last_updated ?? lastLoadedAt;
  useEffect(() => {
    // ステータスバーの最終読み込み表示へ渡し、ページを離れたら消す。
    setThreadListLoadedAt(tabId, loadedAt);
    return () => setThreadListLoadedAt(tabId, null);
  }, [loadedAt, tabId]);
  useEffect(() => {
    let cancelled = false;
    void getThreadListSnapshots(page.boardUrl)
      .then((entries) => {
        if (!cancelled) setSnapshots(entries);
      })
      .catch((error: unknown) => {
        logger.error("スレ一覧のスナップショットを読み込めませんでした:", error);
        if (!cancelled) toast.error("スレ一覧の履歴を読み込めませんでした");
      });
    return () => {
      cancelled = true;
    };
  }, [page.boardUrl, snapshotRevision, toast]);
  useEffect(() => {
    // 板の切り替えや明示的な更新後は、保存済みの過去一覧から最新表示に戻す。
    selectThreadListSnapshot(tabId, null);
    return () => selectThreadListSnapshot(tabId, null);
  }, [page.boardUrl, refreshKey, tabId]);
  useThreadListReadStateSync({ boardUrl: page.boardUrl, isActive, setThreads });
  useThreadListAutoRefresh({
    boardUrl: page.boardUrl,
    refreshKey,
    isActive,
    isAutoRefreshEnabled,
    hasSelectedSnapshot: selectedSnapshot != null,
    loading,
    autoRefreshRequestRef,
    runTabCommand,
    viewWindow,
    viewDocument,
  });
  // 変更理由: 更新開始後のloading中もwheel更新の共有cooldownとindicatorを維持し、
  // 画面切替で別の一覧/スレッドから連続更新できる隙間を作らない。
  const wheelPagination = useWheelPagination({
    isEnabled: isActive,
    isLoading: loading,
    cooldownScopeKey: manualRefreshScopeKey,
    containerRef: effectiveScrollContainerRef,
    edge: "top",
    ignoreScrollMomentum: true,
    onRefresh: () => requestManualRefresh("wheel"),
  });
  // 変更理由: スレ一覧ではフィルタバーを常設するため、開閉の状態は持たない。
  // 通知の上端位置を合わせ、タイトルバーの開閉ボタンを隠せるよう、開いている・常時表示として共有する。
  useEffect(() => {
    setFilterToolbarOpen(tabId, true);
    setFilterToolbarPinned(tabId, true);
    return () => {
      setFilterToolbarOpen(tabId, false);
      setFilterToolbarPinned(tabId, false);
    };
  }, [tabId]);
  const {
    contextMenuState,
    openContextMenu,
    closeContextMenu,
    contextMenuItems,
    contextMenuNavigationActions,
    threadTitleNgDialog,
  } = useThreadListContextMenu({
    page,
    navigationTab,
    viewSurface,
    toast,
    bookmarkRevision,
    runTabCommand,
    requestManualRefresh: refreshFromContextMenu,
  });
  const { column: sortColumn, direction: sortDirection } = sortPreference;

  // Ctrl+Fで検索バーを開く
  // useEffect(() => {
  //   const handleKeyDown = (e: KeyboardEvent) => {
  //     if (e.ctrlKey && e.key === "f") {
  //       e.preventDefault();
  //       setShowSearch(true);
  //     }
  //   };
  //   window.addEventListener("keydown", handleKeyDown);
  //   return () => window.removeEventListener("keydown", handleKeyDown);
  // }, []);

  const handleSort = useCallback(
    (column: ThreadListSortColumn) => {
      setSortPreference((previous) => nextSortPreference(previous, column));
    },
    [setSortPreference],
  );

  // ソート・検索フィルタ適用後のスレッド一覧
  const displayThreads = useMemo(() => {
    // 変更理由: ブックマークは一覧取得とは別に更新されるため、revision を明示的に
    // 参照して、このメモ化結果だけを再計算すれば星表示を同期できるようにする。
    void bookmarkRevision;
    return buildDisplayThreads({
      threads,
      now: selectedSnapshot?.last_updated ?? Date.now(),
      searchQuery,
      searchOptions,
      sort: sortPreference,
      isBookmarked: readBookmarkStatus,
    });
  }, [bookmarkRevision, threads, sortPreference, searchOptions, searchQuery, selectedSnapshot]);

  const handleThreadClick = useCallback(
    ({ thread }: DisplayThread) => {
      dispatch(tabActions.navigate({ type: "thread", title: thread.title, threadUrl: thread.url }));
    },
    [dispatch],
  );

  // 空白部分のダブルクリックによる更新。
  // 設定項目は持たず常に有効にする。誤操作防止のためリンクやテキスト選択中などは除外する。
  const handleDoubleClick = useCallback(
    (e: React.MouseEvent) => {
      // Androidでは連続タップで一覧が意図せず更新されないようにする。
      if (isTauriAndroidBuild()) return;
      const target = e.target as HTMLElement;

      if (target.closest(DOUBLE_CLICK_REFRESH_EXCLUDED_SELECTOR)) {
        return;
      }

      // テキスト選択中はリロードしない
      if (viewWindow.getSelection()?.toString()) {
        return;
      }

      requestManualRefresh("doubleClick");
    },
    [requestManualRefresh, viewWindow],
  );

  const openThreadInNewTab = useCallback(
    ({ thread }: DisplayThread) => {
      // ミドルクリックの新規スレは設定に関わらず背景で開き、既存スレの選択はTabStoreに任せる。
      dispatch(
        tabActions.openInNewTab(
          { type: "thread", title: thread.title, threadUrl: thread.url },
          { background: true },
        ),
      );
    },
    [dispatch],
  );

  const handleTableSort = useCallback(
    (key: string) => {
      if (isSortColumn(key)) handleSort(key);
    },
    [handleSort],
  );

  const { ngCount: threadListNgCount, highlightCount: threadListHighlightCount } = useMemo(
    () => countThreadListFlags(threads),
    [threads],
  );
  const visibleDisplayThreads = useMemo(
    () => filterVisibleThreads(displayThreads, isNgTemporarilyDisabled),
    [displayThreads, isNgTemporarilyDisabled],
  );
  const searchMatchedCount = useMemo(
    () => countSearchMatchedThreads(visibleDisplayThreads),
    [visibleDisplayThreads],
  );

  useEffect(() => {
    // 変更理由: 一覧の検索・NG適用後に実際に見えているスレ数を示し、
    // ステータスバーの件数と画面上の一覧件数を一致させる。
    setPageCount(pageCountKey, {
      kind: "threadList",
      count: loading && threads.length === 0 ? null : searchMatchedCount,
    });
    return () => setPageCount(pageCountKey, null);
  }, [loading, pageCountKey, searchMatchedCount, setPageCount, threads.length]);

  const threadSections = useMemo(() => {
    const sections = buildThreadSections(visibleDisplayThreads, isNgTemporarilyDisabled);
    if (!isTauriAndroidBuild()) return sections;
    // 件数は操作バーに表示されるため、通常一覧の見出しを省いて本文を広くする。
    return sections.map((section) =>
      section.key === "normal" ? { ...section, label: undefined } : section,
    );
  }, [isNgTemporarilyDisabled, visibleDisplayThreads]);

  useEffect(() => {
    // 件数表示は検索/ソートの表示結果ではなく、取得済み一覧全体を基準にする。
    setThreadListStats({
      ngCount: threadListNgCount,
      highlightCount: threadListHighlightCount,
    });
    return () => {
      setThreadListStats({ ngCount: 0, highlightCount: 0 });
    };
  }, [setThreadListStats, threadListHighlightCount, threadListNgCount]);

  // 条件付きで早期返却するとhooksの呼び出し数が変わってReactエラーになるため、
  // JSXレベルで条件分岐をして、すべてのhooksをレンダーパスの上部で呼び出す
  // 変更理由: IDBキャッシュや前回の一覧が見えている間は一覧を残し、取得結果で差し替える。
  // 一覧が空のときだけ読み込み表示にして、ロード中に画面全体を隠さないようにする。
  if (loading && threads.length === 0 && !isAutoRefreshing) {
    return (
      <div className="page-status">
        <Spinner size="sm" aria-label="スレ一覧を読み込み中" />
        <span>読み込み中...</span>
      </div>
    );
  }

  // 通信に失敗しても履歴があれば、過去の一覧を選択できる状態を残す。
  if (error && threads.length === 0 && snapshots.length === 0) {
    return (
      <div className="page-status page-status--error">
        <p>{error}</p>
        <button className="page-status__retry" onClick={fetchThreads}>
          再試行
        </button>
      </div>
    );
  }

  return (
    <ThreadListView
      rows={[]}
      loading={false}
      error={null}
      query={searchQuery}
      onQueryChange={setSearchQuery}
      searchMode="custom"
      searchContent={
        <SearchBar
          query={searchQuery}
          onQueryChange={setSearchQuery}
          searchOptions={searchOptions}
          onSearchOptionsChange={setSearchOptions}
          hitCount={searchMatchedCount}
          autoFocus={false}
        />
      }
      onDoubleClick={handleDoubleClick}
    >
      <PullRefreshIndicator
        edge="top"
        containerRef={effectiveScrollContainerRef}
        enabled={isActive}
        loading={loading}
        error={error}
        scopeKey={manualRefreshScopeKey}
        onRefresh={() => requestManualRefresh("pull")}
      />
      <WheelScrollIndicator
        {...wheelPagination}
        threshold={WHEEL_THRESHOLD}
        portalContainerRef={effectiveScrollContainerRef}
      />
      {showRefreshOverlay && (
        <div
          className={`thread-list-page__loading-overlay${loading ? " thread-list-page__loading-overlay--visible" : ""}`}
          role="status"
          aria-live="polite"
        >
          <Spinner size="sm" aria-label="スレ一覧を読み込み中" />
          <span>スレ一覧を読み込み中...</span>
        </div>
      )}
      {error && <div className="thread-list-page__notice">{error}</div>}
      <SimpleDataTable
        columns={THREAD_LIST_COLUMNS}
        rows={visibleDisplayThreads}
        highlightQuery={searchQuery}
        sections={threadSections}
        getRowKey={({ thread }) => thread.url}
        getRowTooltip={({ thread }) => thread.title}
        getRowClassName={(row) => getThreadRowClassName(row, isNgTemporarilyDisabled)}
        onRowClick={handleThreadClick}
        onRowMiddleClick={openThreadInNewTab}
        onRowContextMenu={({ thread }, x, y) => openContextMenu(thread, x, y)}
        sortColumn={sortColumn ?? undefined}
        sortDirection={sortDirection}
        onSort={handleTableSort}
        columnVisibilityStorageKey={THREAD_LIST_COLUMN_VISIBILITY_STORAGE_KEY}
        columnVisibilityLockedKeys={THREAD_LIST_COLUMN_VISIBILITY_LOCKED_KEYS}
        columnOrderStorageKey={THREAD_LIST_COLUMN_ORDER_STORAGE_KEY}
      />
      {contextMenuState && (
        <ContextMenu
          x={contextMenuState.x}
          y={contextMenuState.y}
          items={contextMenuItems}
          header={contextMenuNavigationActions}
          onClose={closeContextMenu}
        />
      )}
      <ThreadTitleNgDialog controller={threadTitleNgDialog} />
    </ThreadListView>
  );
};
