import { Star } from "lucide-react";
import { ChURL } from "packages/chlib/src/url/ChURL";
import React from "react";
import { createLogger } from "src/app/logger";
import { getStore2String, setStore2String } from "src/app/Store2Storage";
import { countUnreadResponses } from "src/features/thread/domain/unread-count";
import type { IThread } from "src/service-container/interfaces";
import { SearchHighlight } from "src/view/browser/components/SearchHighlight";
import type { ColumnDef } from "src/view/browser/components/SimpleDataTable";
import { formatRelativeTime } from "src/view/browser/utils/date-time";
import type { SearchOptions } from "src/view/browser/utils/search-normalize";

const logger = createLogger("thread-list");

const UI_CACHE_STORE = "UICache";
const threadListCacheKey = (boardUrl: string) => `threadList:${boardUrl}`;

// 変更理由: 通常ページと下部パネルは別マウントになるため、一覧を共有のIDBキャッシュから
// 復元し、通信中も直前の表示を維持してページ切替時のちらつきを抑える。
export async function getThreadListCache(boardUrl: string): Promise<IThread[] | null> {
  try {
    // platform はブラウザ用 polyfill を読み込むため、一覧パネルを実際に使う時だけ遅延読込する。
    // これにより書き込みパネルだけを使うテスト・起動経路へ不要な拡張API依存を持ち込まない。
    const { platform } = await import("src/app");
    const store = platform.storage.getStore(UI_CACHE_STORE);
    const entry = (await store.get(threadListCacheKey(boardUrl))) as
      | { url: string; data: IThread[] }
      | undefined;
    return entry?.data ?? null;
  } catch (error) {
    logger.error("cache read failed:", error);
    return null;
  }
}

export async function setThreadListCache(boardUrl: string, threads: IThread[]): Promise<void> {
  try {
    const { platform } = await import("src/app");
    const store = platform.storage.getStore(UI_CACHE_STORE);
    await store.put({ url: threadListCacheKey(boardUrl), data: threads });
  } catch (error) {
    logger.error("cache save failed:", error);
  }
}

export type ThreadListSortColumn =
  | "num"
  | "title"
  | "resCount"
  | "unreadCount"
  | "heat"
  | "createdAt";
export type ThreadListSortDirection = "asc" | "desc";
export type ThreadListSortPreference = {
  column: ThreadListSortColumn | null;
  direction: ThreadListSortDirection;
};

const THREAD_LIST_SORT_STORAGE_KEY = "chlens_browser_thread_list_sort_by_site";
export const THREAD_LIST_COLUMN_VISIBILITY_STORAGE_KEY =
  "chlens_browser_thread_list_columns_visibility";
export const THREAD_LIST_COLUMN_ORDER_STORAGE_KEY = "chlens_browser_thread_list_columns_order";
export const THREAD_LIST_COLUMN_VISIBILITY_LOCKED_KEYS = ["title"] as const;
const DEFAULT_THREAD_LIST_SORT: ThreadListSortPreference = { column: null, direction: "asc" };

const BG_COLOR_PRESETS: Record<string, string> = {
  // 変更理由: 淡い背景色では縦線が見えにくいため、Material Design の 500 番の色を縦線に使う。
  yellow: "#ffeb3b",
  blue: "#2196f3",
  green: "#4caf50",
  red: "#f44336",
  purple: "#9c27b0",
  orange: "#ff9800",
  pink: "#e91e63",
  cyan: "#00bcd4",
  lime: "#cddc39",
  amber: "#ffc107",
};

export type DividerStyle = React.CSSProperties & {
  "--data-table-divider-accent"?: string;
};

function resolveHighlightColor(bgColor: string): string {
  return BG_COLOR_PRESETS[bgColor] ?? bgColor;
}

export function createHighlightDividerStyle(bgColor: string): DividerStyle {
  return { "--data-table-divider-accent": resolveHighlightColor(bgColor) };
}

export function isSortColumn(value: string): value is ThreadListSortColumn {
  return (
    value === "num" ||
    value === "title" ||
    value === "resCount" ||
    value === "unreadCount" ||
    value === "heat" ||
    value === "createdAt"
  );
}

export function isSortDirection(value: string): value is ThreadListSortDirection {
  return value === "asc" || value === "desc";
}

function resolveThreadListSortSiteKey(boardUrl: string): string {
  try {
    const tsld = new ChURL(boardUrl).getTsld();
    if (tsld) return tsld;
  } catch {
    // URL 正規化に失敗しても hostname fallback で設定を分離できるようにする。
  }
  try {
    return new window.URL(boardUrl).hostname.toLowerCase();
  } catch {
    return boardUrl;
  }
}

export function readThreadListSortPreference(boardUrl: string): ThreadListSortPreference {
  try {
    const raw = getStore2String(THREAD_LIST_SORT_STORAGE_KEY);
    if (!raw) return DEFAULT_THREAD_LIST_SORT;
    const stored = JSON.parse(raw) as Record<string, Partial<ThreadListSortPreference> | undefined>;
    const preference = stored[resolveThreadListSortSiteKey(boardUrl)];
    const direction = preference?.direction ?? "";
    if (preference?.column === null) return DEFAULT_THREAD_LIST_SORT;
    if (preference?.column && isSortColumn(preference.column) && isSortDirection(direction)) {
      return { column: preference.column, direction };
    }
  } catch (error) {
    logger.error("sort preference read failed:", error);
  }
  return DEFAULT_THREAD_LIST_SORT;
}

export function writeThreadListSortPreference(
  boardUrl: string,
  preference: ThreadListSortPreference,
): void {
  try {
    const raw = getStore2String(THREAD_LIST_SORT_STORAGE_KEY);
    const stored = raw ? (JSON.parse(raw) as Record<string, ThreadListSortPreference>) : {};
    stored[resolveThreadListSortSiteKey(boardUrl)] = preference;
    void setStore2String(THREAD_LIST_SORT_STORAGE_KEY, JSON.stringify(stored));
  } catch (error) {
    logger.error("sort preference save failed:", error);
  }
}

export function calcHeat(now: number, created: number, resCount: number): string {
  if (!Number.isFinite(created) || created > now) return "0.0";
  const elapsed = Math.max((now - created) / 1000, 1) / (24 * 60 * 60);
  return (resCount / elapsed).toFixed(1);
}

export function formatExactThreadCreatedAt(createdAt: number): string {
  const date = new Date(createdAt);
  if (!Number.isFinite(createdAt) || Number.isNaN(date.getTime())) return "-";

  const pad2 = (value: number): string => value.toString().padStart(2, "0");
  return `${date.getFullYear()}/${pad2(date.getMonth() + 1)}/${pad2(date.getDate())} ${pad2(date.getHours())}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())}`;
}

export function isThreadVisited(thread: Pick<IThread, "readState">): boolean {
  // 変更理由: readState が存在するスレは一度開かれたと判断し、未読表示と同じ基準で
  // 一覧上の文字色を控えめにして未閲覧スレとの視認性を分ける。
  return thread.readState != null;
}

export type DisplayThread = {
  thread: IThread;
  originalIndex: number;
  unreadCount: number;
  heat: number;
  isBookmarked: boolean;
  /** 検索語に一致したか。検索していない間は常に true。一致しない行は消さずに末尾へ降格する。 */
  searchMatched: boolean;
  highlightQuery?: string;
  highlightOptions?: SearchOptions;
};

/** 一覧では既読位置のないスレを未読 0 として扱い、未読バッジの対象にしない。 */
export function getThreadUnreadCount(thread: Pick<IThread, "resCount" | "readState">): number {
  return countUnreadResponses(thread.resCount, thread.readState) ?? 0;
}

export const THREAD_LIST_COLUMNS: ColumnDef<DisplayThread>[] = [
  {
    key: "num",
    header: "No.",
    headerClassName: "thread-list__th--num",
    cellClassName: "thread-list__num",
    sortable: true,
    cell: ({ originalIndex }) => originalIndex,
  },
  {
    key: "title",
    header: "タイトル",
    headerClassName: "thread-list__th--title",
    cellClassName: "thread-list__title",
    sortable: true,
    searchable: true,
    cell: ({ thread, isBookmarked, highlightQuery, highlightOptions }) => {
      return (
        <span className="thread-list__title-content">
          {isBookmarked ? (
            <Star
              className="thread-list__bookmark-star"
              size={14}
              fill="currentColor"
              aria-label="ブックマーク済み"
            />
          ) : null}
          <span className="thread-list__title-text">
            <SearchHighlight
              text={thread.title}
              query={highlightQuery ?? ""}
              options={highlightOptions}
            />
          </span>
          {/* 変更理由: ハイライトの識別はセクション先頭の縦線と見出しで十分なため、
              各アイテムへ補助バッヂを重ねずタイトルの視認性を保つ。 */}
        </span>
      );
    },
  },
  {
    key: "resCount",
    header: "レス",
    headerClassName: "thread-list__th--count",
    cellClassName: "thread-list__count thread-list__res-count",
    sortable: true,
    cell: ({ thread }) => thread.resCount,
  },
  {
    key: "unreadCount",
    header: "未読",
    headerClassName: "thread-list__th--count",
    cellClassName: "thread-list__count thread-list__unread-count",
    sortable: true,
    cell: ({ unreadCount }) =>
      unreadCount > 0 ? <span className="thread-list__unread-badge">{unreadCount}</span> : null,
  },
  {
    key: "heat",
    header: "勢い",
    headerClassName: "thread-list__th--heat",
    cellClassName: "thread-list__heat",
    sortable: true,
    cell: ({ heat }) => heat.toFixed(1),
  },
  {
    key: "createdAt",
    header: "作成日時",
    headerClassName: "thread-list__th--created-at",
    cellClassName: "thread-list__created-at",
    sortable: true,
    cellTooltip: ({ thread }) => formatExactThreadCreatedAt(thread.createdAt),
    cell: ({ thread }) => formatRelativeTime(thread.createdAt),
  },
];
