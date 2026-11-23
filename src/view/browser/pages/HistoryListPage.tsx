import { getThreadRecordKey, normalizeReadStateUrl } from "packages/chlib/src/index";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { platform } from "src/app";
import { createLogger } from "src/app/logger";
import type { LogRecord, LogSearchPreview } from "src/core/storage/Cache";
import { container } from "src/service-container/index";
import { SearchBar } from "src/view/browser/components/SearchBar";
import { SearchHighlight } from "src/view/browser/components/SearchHighlight";
import { ColumnDef } from "src/view/browser/components/SimpleDataTable";
import { VirtualizedDataTable } from "src/view/browser/components/VirtualizedDataTable";
import { useQuickAccessFilterToolbar } from "src/view/browser/hooks/use-quick-access-filter-toolbar";
import { tabActions } from "src/view/browser/state/tabs/tab-store-actions";
import { useTabDispatch, useTabViewState } from "src/view/browser/state/tabs/use-tab-store";
import { ContextMenu } from "src/view/browser/ui/ContextMenu";
import { Spinner } from "src/view/browser/ui/Spinner";
import { formatCompactDateTime, normalizeLegacyTimestamp } from "src/view/browser/utils/date-time";
import {
  historyContentTerms,
  historyPositiveContentTerms,
  matchesHistorySearch,
  parseHistorySearchQuery,
} from "src/view/browser/utils/history-search-query";
import { parseInternalBrowserPage } from "src/view/browser/utils/link-routing";
import { findSearchMatchRanges } from "src/view/browser/utils/search-highlight";
import { matchesSearchQuery } from "src/view/browser/utils/search-normalize";

const logger = createLogger("view/browser");

const PAGE_SIZE = 500;
const LOAD_MORE_THRESHOLD = 12;

type SortDirection = "asc" | "desc";
type SortColumn = "title" | "boardTitle" | "unreadCount" | "viewedDate";

interface SortState {
  column: SortColumn | null;
  direction: SortDirection;
}

const DEFAULT_SORT_STATE: SortState = {
  column: null,
  direction: "asc",
};

interface HistoryEntry {
  url: string;
  title: string;
  boardTitle: string;
  unreadCount: number;
  viewedDate: number;
  hasHistory?: boolean;
  hasLog?: boolean;
  preview?: LogSearchPreview | null;
  previewQuery?: string;
}

function threadKey(url: string): string {
  return getThreadRecordKey(url) ?? url;
}

interface LegacyHistoryLike {
  url?: unknown;
  title?: unknown;
  boardTitle?: unknown;
  date?: unknown;
  viewedDate?: unknown;
}

interface LegacyReadStateLike {
  url?: unknown;
  read?: unknown;
  received?: unknown;
}

interface HistoryPageResult {
  entries: HistoryEntry[];
  hasMore: boolean;
}

// 変更理由: タブ再マウント時やブラウザ再起動後に「読み込み中」しか表示されないのを防ぐため、
// 前回の取得結果をIDBに永続化し、新しいデータの取得中は古い結果を表示し続ける。
const UI_CACHE_STORE = "UICache";
const HISTORY_CACHE_KEY = "historyList";

const getHistoryCache = async (): Promise<HistoryEntry[] | null> => {
  try {
    const store = platform.storage.getStore(UI_CACHE_STORE);
    const entry = (await store.get(HISTORY_CACHE_KEY)) as
      | { url: string; data: HistoryEntry[] }
      | undefined;
    return entry?.data ?? null;
  } catch {
    return null;
  }
};

const setHistoryCache = async (entries: HistoryEntry[]): Promise<void> => {
  try {
    const store = platform.storage.getStore(UI_CACHE_STORE);
    await store.put({ url: HISTORY_CACHE_KEY, data: entries });
  } catch (error) {
    logger.error("cache save failed:", error);
  }
};

function normalizeString(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function normalizeNumber(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }

  if (typeof value === "string") {
    const parsed = Number.parseFloat(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }

  return 0;
}

function normalizeReadStateLookupUrl(url: string): string {
  // 変更理由: 既読保存側と履歴側の掲示板ホスト正規化がずれて未読数が欠けないよう共有規則を使う。
  return normalizeReadStateUrl(url);
}

async function readHistoryUnreadCountIndex(): Promise<Map<string, number>> {
  try {
    // 変更理由: window.app 経由の既読情報の取得をやめ、サービスコンテナだけを入口にする
    // （docs/plans/legacy-window-app-plan.md の Phase 1）。
    const raw = await container.readState.getAll();
    if (!Array.isArray(raw)) {
      return new Map();
    }

    const unreadCountIndex = new Map<string, number>();
    for (const value of raw) {
      const item = value as LegacyReadStateLike;
      const url = normalizeString(item.url);
      if (!url) {
        continue;
      }

      const unreadCount = Math.max(
        Math.trunc(normalizeNumber(item.received)) - Math.trunc(normalizeNumber(item.read)),
        0,
      );

      const lookupUrl = normalizeReadStateLookupUrl(url);
      const prevUnreadCount = unreadCountIndex.get(lookupUrl) ?? 0;
      if (unreadCount > prevUnreadCount) {
        unreadCountIndex.set(lookupUrl, unreadCount);
      }
    }

    return unreadCountIndex;
  } catch {
    // 未読数取得に失敗しても履歴一覧自体は表示を続ける。
    return new Map();
  }
}

async function readHistoryEntriesPage(
  offset: number | undefined,
  count: number,
  unreadCountIndex: ReadonlyMap<string, number>,
): Promise<HistoryPageResult> {
  // window.app ではなくサービスコンテナの閲覧履歴から読む（legacy-window-app-plan の Phase 1）。
  const raw = await container.history.get(offset, count);
  if (!Array.isArray(raw)) {
    return { entries: [], hasMore: false };
  }

  const entries = raw
    .map((value) => {
      const item = value as LegacyHistoryLike;
      const url = normalizeString(item.url);
      if (!url) {
        return null;
      }

      // 変更理由: 旧UIの履歴DBは `date` で保存されたレコードが残るため、
      // new-ui でも双方を吸収して閲覧日時を欠損させない。
      const viewedDate = normalizeLegacyTimestamp(item.viewedDate ?? item.date);

      return {
        url,
        title: normalizeString(item.title, url),
        boardTitle: normalizeString(item.boardTitle),
        unreadCount: unreadCountIndex.get(normalizeReadStateLookupUrl(url)) ?? 0,
        viewedDate,
      } satisfies HistoryEntry;
    })
    .filter((item): item is HistoryEntry => item !== null);

  return {
    entries,
    hasMore: raw.length === count,
  };
}

const COLUMNS: ColumnDef<HistoryEntry>[] = [
  {
    key: "title",
    header: "タイトル",
    headerClassName: "simple-data-table__th--title",
    cellClassName: "simple-data-table__title",
    sortable: true,
    searchable: true,
    cell: (row) => row.title,
  },
  {
    key: "boardTitle",
    header: "板",
    headerClassName: "simple-data-table__th--history-board",
    cellClassName: "simple-data-table__history-board",
    sortable: true,
    searchable: true,
    cell: (row) => row.boardTitle || "-",
  },
  {
    key: "unreadCount",
    header: "未読",
    headerClassName: "simple-data-table__th--count",
    cellClassName: "simple-data-table__count",
    sortable: true,
    cell: (row) => (row.unreadCount > 0 ? row.unreadCount : ""),
  },
  {
    key: "viewedDate",
    header: "閲覧日時",
    headerClassName: "simple-data-table__th--history-date",
    cellClassName: "simple-data-table__history-date",
    sortable: true,
    cell: (row) => (row.viewedDate ? formatCompactDateTime(row.viewedDate) : "閲覧日時不明"),
  },
];

const PREVIEW_COLUMN: ColumnDef<HistoryEntry> = {
  key: "preview",
  header: "レスプレビュー",
  headerClassName: "simple-data-table__th--log-preview",
  cellClassName: "simple-data-table__log-preview",
  cell: (row) =>
    row.preview ? (
      <div className="log-search-preview">
        <span className="log-search-preview__number">レス{row.preview.responseNumber}</span>
        <span className="log-search-preview__text">
          <SearchHighlight text={row.preview.text} query={row.previewQuery ?? ""} />
        </span>
      </div>
    ) : null,
};

const COLUMN_VISIBILITY_STORAGE_KEY = "chlens_browser_history_list_columns_visibility";
const COLUMN_VISIBILITY_LOCKED_KEYS = ["title"] as const;

interface HistoryListPageProps {
  tabId: string;
  isActive: boolean;
  refreshKey: number;
  legacyLogList?: boolean;
}

export const HistoryListPage: React.FC<HistoryListPageProps> = ({
  tabId,
  isActive,
  refreshKey,
  legacyLogList = false,
}) => {
  // タブ切り替えなど他タブ操作のたびにフル状態を再購読して再レンダリングされないよう、
  // dispatch のみ取得する安定したフックを使う。isActive は親から props で受け取る。
  const dispatch = useTabDispatch();
  const { state: persistedViewState, update: updateViewState } = useTabViewState(tabId, {
    type: legacyLogList ? "logList" : "historyList",
    title: "閲覧履歴",
  });
  const [entries, setEntries] = useState<HistoryEntry[]>([]);
  const [logs, setLogs] = useState<LogRecord[]>([]);
  const [logsLoading, setLogsLoading] = useState(true);
  const [logRevision, setLogRevision] = useState(0);
  const [logError, setLogError] = useState<string | null>(null);
  const [bodyResults, setBodyResults] = useState<Map<
    string,
    { terms: Set<string>; preview: LogSearchPreview | null; previewQuery: string }
  > | null>(null);
  const [bodyLoading, setBodyLoading] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [contextMenuState, setContextMenuState] = useState<{
    entry: HistoryEntry;
    x: number;
    y: number;
  } | null>(null);
  const [searchQuery, setSearchQuery] = useState(() => {
    const query = persistedViewState.searchQuery ?? "";
    return legacyLogList && persistedViewState.searchMode === "body" && query
      ? `content:"${query.replaceAll('"', "")}"`
      : query;
  });
  const [sortState, setSortState] = useState<SortState>(() => {
    const column = persistedViewState.sortColumn;
    return {
      column:
        typeof column === "string" && COLUMNS.some((candidate) => candidate.key === column)
          ? (column as SortColumn)
          : null,
      direction: persistedViewState.sortDirection === "desc" ? "desc" : "asc",
    };
  });

  useEffect(() => {
    updateViewState({
      searchQuery,
      sortColumn: sortState.column,
      sortDirection: sortState.direction,
      ...(legacyLogList ? { searchMode: "title" as const } : {}),
    });
  }, [legacyLogList, searchQuery, sortState, updateViewState]);

  const { isFilterOpen, closeFilterToolbar } = useQuickAccessFilterToolbar({
    tabId,
    isActive,
    searchQuery,
    setSearchQuery,
  });

  const seenUrlsRef = React.useRef<Set<string>>(new Set());
  const nextOffsetRef = React.useRef(0);
  const hasMoreRef = React.useRef(true);
  const isLoadingPageRef = React.useRef(false);
  const pendingReloadRef = React.useRef(false);
  const hasLoadedEntriesRef = React.useRef(false);
  const unreadCountIndexRef = React.useRef<Map<string, number>>(new Map());
  const wasActiveRef = React.useRef(isActive);

  const loadNextPage = useCallback(async function loadPage(reset = false): Promise<void> {
    if (isLoadingPageRef.current) {
      // 仮タイトルの読込中に確定タイトルが保存されても、更新通知を捨てず完了後に再取得する。
      pendingReloadRef.current ||= reset;
      return;
    }
    if (!reset && !hasMoreRef.current) {
      return;
    }

    isLoadingPageRef.current = true;
    setError(null);

    if (reset) {
      setLoading(true);
      seenUrlsRef.current = new Set();
      nextOffsetRef.current = 0;
      hasMoreRef.current = true;
      setHasMore(true);
      unreadCountIndexRef.current = await readHistoryUnreadCountIndex();
    } else {
      setLoadingMore(true);
    }

    let currentOffset = reset ? 0 : nextOffsetRef.current;
    const uniqueRows: HistoryEntry[] = [];

    try {
      // 変更理由: `History.getUnique()` の offset は raw レコード基準なので、
      // 無限読み込みでページを跨ぐと重複URLが再登場しうる。
      // new-ui では raw 履歴を段階取得し、URL単位で前段重複除外して一覧の一意性を保つ。
      while (true) {
        // 変更理由: History.get() は offset 未指定時だけ先頭ページを安全に読める。
        // 0 を渡すと内部で IDBCursor.advance(0) になって例外化するため、
        // 先頭ページは undefined、それ以降だけ正の offset を渡す。
        const page = await readHistoryEntriesPage(
          currentOffset > 0 ? currentOffset : undefined,
          PAGE_SIZE,
          unreadCountIndexRef.current,
        );
        currentOffset += PAGE_SIZE;
        hasMoreRef.current = page.hasMore;
        setHasMore(page.hasMore);

        for (const row of page.entries) {
          if (seenUrlsRef.current.has(threadKey(row.url))) {
            continue;
          }
          seenUrlsRef.current.add(threadKey(row.url));
          uniqueRows.push(row);
        }

        if (uniqueRows.length > 0 || !page.hasMore) {
          break;
        }
      }

      nextOffsetRef.current = currentOffset;
      hasLoadedEntriesRef.current = true;
      setEntries((prev) => {
        const next = reset ? uniqueRows : [...prev, ...uniqueRows];
        void setHistoryCache(next);
        return next;
      });
    } catch (e) {
      logger.error("閲覧履歴の読み込みに失敗しました", e);
      const message = e instanceof Error ? e.message : "閲覧履歴の読み込みに失敗しました";
      setError(message);
      if (reset) {
        setEntries([]);
      }
    } finally {
      isLoadingPageRef.current = false;
      if (reset) {
        setLoading(false);
      } else {
        setLoadingMore(false);
      }
    }
    if (pendingReloadRef.current) {
      // 削除・再保存などの連続通知を一度の再読込へまとめ、最終的なDB内容を表示する。
      pendingReloadRef.current = false;
      await loadPage(true);
    }
  }, []);

  const loadEntries = useCallback(async () => {
    await loadNextPage(true);
  }, [loadNextPage]);

  // 変更理由: IDBキャッシュから前回の閲覧履歴を復元し、新しいデータの取得中は古い結果を表示し続ける。
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const cached = await getHistoryCache();
      // キャッシュ復元がDB取得より遅れても、確定タイトルを古いURL表示へ戻さない。
      if (!cancelled && !hasLoadedEntriesRef.current && cached && cached.length > 0) {
        setEntries(cached);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    // 変更理由: ナビバーの「更新」は RELOAD で reloadKey を進める実装なので、
    // 履歴ページ側で refreshKey 変化を購読して明示的に再読込する。
    void loadEntries();
  }, [loadEntries, refreshKey]);

  useEffect(() => {
    if (isActive && !wasActiveRef.current) {
      // 変更理由: hidden のまま保持された履歴ページで通知を取りこぼしても、
      // 前面復帰時に再同期して stale 一覧のまま戻るのを防ぐ。
      void loadEntries();
    }

    wasActiveRef.current = isActive;
  }, [isActive, loadEntries]);

  useEffect(() => {
    const handleHistoryUpdated = () => {
      // 変更理由: 閲覧履歴ページは hidden のまま保持されるため、
      // スレ閲覧後に戻った時点で新着行を反映できるよう保存通知で先に再読込する。
      void loadEntries();
    };

    container.message.on("history_updated", handleHistoryUpdated);

    return () => {
      container.message.off("history_updated", handleHistoryUpdated);
    };
  }, [loadEntries]);

  useEffect(() => {
    const handleLogUpdated = () => setLogRevision((revision) => revision + 1);
    container.message.on("log_updated", handleLogUpdated);
    return () => container.message.off("log_updated", handleLogUpdated);
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLogsLoading(true);
    setLogError(null);
    void (async () => {
      try {
        const all: LogRecord[] = [];
        for (let offset = 0; ; offset += PAGE_SIZE) {
          const page = await container.threadLog.listLogs(offset, PAGE_SIZE);
          if (cancelled) return;
          all.push(...page);
          if (page.length < PAGE_SIZE) break;
        }
        setLogs(all);
      } catch (error) {
        logger.error("保存ログ一覧の読み込みに失敗しました", error);
        if (!cancelled)
          setLogError("保存ログの読み込みに失敗しました。更新して再試行してください。");
      } finally {
        if (!cancelled) setLogsLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [logRevision, refreshKey]);

  const queryNode = useMemo(() => parseHistorySearchQuery(searchQuery), [searchQuery]);
  const contentTerms = useMemo(() => historyContentTerms(queryNode), [queryNode]);
  const positiveContentTerms = useMemo(
    () => new Set(historyPositiveContentTerms(queryNode)),
    [queryNode],
  );

  useEffect(() => {
    let cancelled = false;
    setBodyResults(null);
    if (contentTerms.length === 0) {
      setBodyLoading(false);
      return;
    }
    setBodyLoading(true);
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const results = new Map<
            string,
            { terms: Set<string>; preview: LogSearchPreview | null; previewQuery: string }
          >();
          let offset = 0;
          while (true) {
            const page = await container.threadLog.scanLogResponsesPage(offset, 50);
            if (cancelled) return;
            for (const log of page.logs) {
              if (log.responses === null) continue;
              const key = threadKey(log.threadUrl);
              const result = results.get(key) ?? {
                terms: new Set<string>(),
                preview: null,
                previewQuery: "",
              };
              for (const response of log.responses) {
                for (const term of contentTerms) {
                  if (!matchesSearchQuery(response.text, term)) continue;
                  result.terms.add(term);
                  if (!result.preview && positiveContentTerms.has(term)) {
                    const match = findSearchMatchRanges(response.text, term)[0];
                    const start = Math.max(0, (match?.start ?? 0) - 64);
                    const end = Math.min(response.text.length, (match?.end ?? 0) + 112);
                    result.preview = {
                      responseNumber: response.number,
                      text: `${start > 0 ? "…" : ""}${response.text.slice(start, end)}${end < response.text.length ? "…" : ""}`,
                    };
                    result.previewQuery = term;
                  }
                }
              }
              results.set(key, result);
            }
            offset = page.nextOffset;
            if (!page.hasMore) break;
          }
          setBodyResults(results);
        } catch (error) {
          logger.error("保存ログの本文検索に失敗しました", error);
          if (!cancelled) setLogError("本文検索に失敗しました。更新して再試行してください。");
        } finally {
          if (!cancelled) setBodyLoading(false);
        }
      })();
    }, 200);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [contentTerms, positiveContentTerms, logRevision, refreshKey]);

  useEffect(() => {
    const handleReadStateUpdated = ({
      read_state: readState,
    }: {
      read_state?: LegacyReadStateLike;
    }) => {
      const url = normalizeString(readState?.url);
      if (!url) {
        return;
      }

      const unreadCount = Math.max(
        Math.trunc(normalizeNumber(readState?.received)) -
          Math.trunc(normalizeNumber(readState?.read)),
        0,
      );
      const lookupUrl = normalizeReadStateLookupUrl(url);
      unreadCountIndexRef.current.set(lookupUrl, unreadCount);
      setEntries((prev) =>
        prev.map((entry) =>
          normalizeReadStateLookupUrl(entry.url) === lookupUrl
            ? {
                ...entry,
                unreadCount,
              }
            : entry,
        ),
      );
    };

    const handleReadStateRemoved = ({ url }: { url?: string }) => {
      const lookupUrl = normalizeReadStateLookupUrl(normalizeString(url));
      if (!lookupUrl) {
        return;
      }

      unreadCountIndexRef.current.delete(lookupUrl);
      // 変更理由: 閲覧履歴タブも hidden のまま状態保持されるため、
      // スレを読んだ後に戻った時点で未読数が追従している状態を維持する。
      setEntries((prev) =>
        prev.map((entry) =>
          normalizeReadStateLookupUrl(entry.url) === lookupUrl
            ? {
                ...entry,
                unreadCount: 0,
              }
            : entry,
        ),
      );
    };

    container.message.on("read_state_updated", handleReadStateUpdated);
    container.message.on("read_state_removed", handleReadStateRemoved);

    return () => {
      container.message.off("read_state_updated", handleReadStateUpdated);
      container.message.off("read_state_removed", handleReadStateRemoved);
    };
  }, []);

  const shouldLoadCompleteDataset =
    searchQuery.trim().length > 0 || sortState.column !== null || logs.length > 0;

  useEffect(() => {
    // 変更理由: 検索やソートは未読込ページが残っていると結果が欠けるため、
    // 明示操作時だけ残りページを順次読み切ってから一覧を確定させる。
    if (!shouldLoadCompleteDataset || loading || loadingMore || error || !hasMore) {
      return;
    }

    void loadNextPage();
  }, [error, hasMore, loadNextPage, loading, loadingMore, shouldLoadCompleteDataset]);

  const handleSort = useCallback((key: string) => {
    if (!COLUMNS.some((column) => column.key === key)) {
      return;
    }

    const column = key as SortColumn;
    setSortState((prev) => {
      if (prev.column !== column) {
        return { column, direction: "asc" };
      }
      if (prev.direction === "asc") {
        return { column, direction: "desc" };
      }
      // 3段階ソート: asc -> desc -> default(未ソート)
      return DEFAULT_SORT_STATE;
    });
  }, []);

  const filtered = useMemo(() => {
    // 履歴の全ページを読んでからログだけの行を加え、後続ページとの重複を防ぐ。
    const byKey = new Map(
      entries.map((entry) => [threadKey(entry.url), { ...entry, hasHistory: true }]),
    );
    for (const log of logs) {
      const key = threadKey(log.threadUrl);
      const existing = byKey.get(key);
      if (existing) {
        byKey.set(key, { ...existing, hasLog: true });
      } else if (!hasMore && !loading) {
        byKey.set(key, {
          url: log.threadUrl,
          title: log.title || log.threadUrl,
          boardTitle: log.boardTitle,
          unreadCount:
            unreadCountIndexRef.current.get(normalizeReadStateLookupUrl(log.threadUrl)) ?? 0,
          viewedDate: 0,
          hasHistory: false,
          hasLog: true,
        });
      }
    }
    const rows = [...byKey.values()].flatMap((entry) => {
      const body = bodyResults?.get(threadKey(entry.url));
      if (!matchesHistorySearch(queryNode, entry.title, entry.boardTitle, body?.terms ?? null))
        return [];
      return [{ ...entry, preview: body?.preview, previewQuery: body?.previewQuery }];
    });

    if (!sortState.column) {
      return rows;
    }

    const sorted = [...rows];
    sorted.sort((a, b) => {
      let result = 0;
      switch (sortState.column) {
        case "title":
          result = a.title.localeCompare(b.title, "ja");
          break;
        case "boardTitle":
          result = a.boardTitle.localeCompare(b.boardTitle, "ja");
          break;
        case "unreadCount":
          result = a.unreadCount - b.unreadCount;
          break;
        case "viewedDate":
          result = a.viewedDate - b.viewedDate;
          break;
      }
      return sortState.direction === "asc" ? result : -result;
    });

    return sorted;
  }, [bodyResults, entries, hasMore, loading, logs, queryNode, sortState]);

  const openEntry = useCallback(
    (entry: HistoryEntry) => {
      const parsed = parseInternalBrowserPage(entry.url);
      if (!parsed) return;

      dispatch(
        tabActions.navigate({
          ...parsed,
          title: entry.title,
          ...(parsed.type === "threadList" ? { boardTitle: entry.boardTitle || entry.title } : {}),
        }),
      );
    },
    [dispatch],
  );

  const openEntryInNewTab = useCallback(
    (entry: HistoryEntry) => {
      const parsed = parseInternalBrowserPage(entry.url);
      if (!parsed) return;

      // ミドルクリックはバックグラウンドで開く（設定に関わらず常にバックグラウンドタブ）
      dispatch(
        tabActions.openInNewTab(
          {
            ...parsed,
            title: entry.title,
            ...(parsed.type === "threadList"
              ? { boardTitle: entry.boardTitle || entry.title }
              : {}),
          },
          { background: true },
        ),
      );
    },
    [dispatch],
  );

  const removeHistoryEntry = useCallback(async (entry: HistoryEntry) => {
    try {
      // 統合時に同じスレとみなしたURLの別表記も、削除後に再登場しないよう消す。
      if (getThreadRecordKey(entry.url)) await container.history.removeThread(entry.url);
      else await container.history.remove(entry.url);
      container.toast.success("閲覧履歴から削除しました");
    } catch (error) {
      logger.error("閲覧履歴の削除に失敗しました", error);
      container.toast.error(
        error instanceof Error ? error.message : "閲覧履歴の削除に失敗しました",
      );
    }
  }, []);

  const removeLogEntry = useCallback(async (entry: HistoryEntry) => {
    try {
      await container.threadLog.deleteLog(entry.url);
      container.message.send("log_updated", { url: entry.url });
      setLogRevision((revision) => revision + 1);
      container.toast.success("保存ログを削除しました");
    } catch (error) {
      logger.error("保存ログの削除に失敗しました", error);
      container.toast.error(
        error instanceof Error ? error.message : "保存ログの削除に失敗しました",
      );
    }
  }, []);

  const handleEndReached = useCallback(() => {
    if (shouldLoadCompleteDataset || loading || loadingMore || error || !hasMore) {
      return;
    }

    void loadNextPage();
  }, [error, hasMore, loadNextPage, loading, loadingMore, shouldLoadCompleteDataset]);

  if (loading && entries.length === 0) {
    return (
      <div className="page-status">
        <Spinner size="sm" aria-label="履歴を読み込み中" />
        <span>読み込み中...</span>
      </div>
    );
  }

  if (error && entries.length === 0) {
    return (
      <div className="page-status page-status--error">
        <p>{error}</p>
        <button className="page-status__retry" onClick={() => void loadEntries()}>
          再試行
        </button>
      </div>
    );
  }

  return (
    <div className="thread-list-page history-list-page">
      {isFilterOpen ? (
        <SearchBar
          query={searchQuery}
          onQueryChange={setSearchQuery}
          onClose={closeFilterToolbar}
          hitCount={filtered.length}
          loading={
            bodyLoading || logsLoading || (shouldLoadCompleteDataset && (loadingMore || hasMore))
          }
          placeholder={"タイトル・板を検索（本文は content:）"}
        />
      ) : null}
      {error ? <div className="thread-list-page__notice">{error}</div> : null}
      {logError ? <div className="thread-list-page__notice">{logError}</div> : null}
      <div className="history-list-page__table">
        <VirtualizedDataTable
          columns={contentTerms.length ? [...COLUMNS, PREVIEW_COLUMN] : COLUMNS}
          rows={filtered}
          highlightQuery=""
          getRowKey={(row) => row.url}
          getRowTooltip={(row) => row.title}
          onRowClick={openEntry}
          onRowMiddleClick={openEntryInNewTab}
          onRowContextMenu={(entry, x, y) => setContextMenuState({ entry, x, y })}
          sortColumn={sortState.column ?? undefined}
          sortDirection={sortState.direction}
          onSort={handleSort}
          estimatedRowHeight={52}
          loadingMore={loadingMore}
          endReachedThreshold={LOAD_MORE_THRESHOLD}
          onEndReached={handleEndReached}
          columnVisibilityStorageKey={COLUMN_VISIBILITY_STORAGE_KEY}
          columnVisibilityLockedKeys={COLUMN_VISIBILITY_LOCKED_KEYS}
        />
      </div>
      {contextMenuState && isActive ? (
        <ContextMenu
          x={contextMenuState.x}
          y={contextMenuState.y}
          items={[
            ...(contextMenuState.entry.hasHistory !== false
              ? [
                  {
                    id: "remove-history-entry",
                    label: "閲覧履歴から削除",
                    danger: true,
                    onSelect: () => void removeHistoryEntry(contextMenuState.entry),
                  },
                ]
              : []),
            ...(contextMenuState.entry.hasLog
              ? [
                  {
                    id: "remove-log-entry",
                    label: "保存ログを削除",
                    danger: true,
                    onSelect: () => void removeLogEntry(contextMenuState.entry),
                  },
                ]
              : []),
          ]}
          onClose={() => setContextMenuState(null)}
        />
      ) : null}
    </div>
  );
};
