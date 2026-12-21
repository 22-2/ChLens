import { createLogger } from "src/app/logger";
import type { IRes } from "src/service-container/interfaces";
import type { ParsedImportedLog } from "src/view/browser/utils/imported-thread";
import {
  getBoardUrlFromThreadUrl,
  parseInternalBrowserPage,
} from "src/view/browser/utils/link-routing";
import type { LogImportFormat } from "src/view/browser/utils/log-import";

const logger = createLogger("view/browser");

const SIKI_LOG_QUERY_KEY = "read_crx_siki";

interface SikiLogEntry {
  body?: unknown;
  id?: unknown;
  mail?: unknown;
  mname?: unknown;
  num?: unknown;
  timestamp?: unknown;
  title?: unknown;
}

interface SikiLogDocument {
  fetchtime?: unknown;
  location?: unknown;
  title?: unknown;
  thread_array?: unknown;
}

export type ParsedSikiLog = ParsedImportedLog;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function asSikiLogEntry(value: unknown): SikiLogEntry | null {
  return isRecord(value) ? value : null;
}

function getString(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function getNonEmptyString(value: unknown): string | null {
  const string = getString(value);
  return string?.trim() ? string.trim() : null;
}

function getPositiveInteger(value: unknown): number | null {
  const number =
    typeof value === "number"
      ? value
      : typeof value === "string" && value.trim() !== ""
        ? Number(value)
        : Number.NaN;
  return Number.isSafeInteger(number) && number > 0 ? number : null;
}

function stripMarkup(value: string): string {
  return value.replace(/<[^>]*>/g, "").trim();
}

function normalizeSikiBody(value: string): string {
  // Sikiの独自anchor要素は本文表示へ残すと、既存のレスアンカー処理が認識できない。
  // 内部テキスト（>>番号）は保持し、既存のMessageProcessorへ解析を委譲する。
  return value.replace(/<anchor\b[^>]*>/gi, "").replace(/<\/anchor\s*>/gi, "");
}

function formatSikiTimestamp(value: unknown): string {
  const rawTimestamp = getPositiveInteger(value);
  if (rawTimestamp === null) {
    return getNonEmptyString(value) ?? "";
  }

  // Sikiのtimestampは通常ミリ秒だが、古いログの秒単位も同じ入口で扱う。
  const timestamp = rawTimestamp < 1_000_000_000_000 ? rawTimestamp * 1_000 : rawTimestamp;
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) {
    return "";
  }

  const parts = new Intl.DateTimeFormat("ja-JP", {
    day: "2-digit",
    hour: "2-digit",
    hour12: false,
    minute: "2-digit",
    month: "2-digit",
    second: "2-digit",
    timeZone: "Asia/Tokyo",
    weekday: "short",
    year: "numeric",
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map(({ type, value: part }) => [type, part]));
  return `${values.year}/${values.month}/${values.day}(${values.weekday}) ${values.hour}:${values.minute}:${values.second}`;
}

/** `parseSikiLogDocument` の動作を切り替える。 */
export interface ParseSikiLogOptions {
  /**
   * アプリが対応していない掲示板（あにまん掲示板やふたばなど）のlocationも、
   * そのURLをスレッドURLとして受け入れる。フォルダの一括取り込みで、対応外の掲示板の
   * ログも閲覧できるようにするための指定。省略時はスレッドURLを判定できないログを拒否する。
   */
  allowUnknownLocation?: boolean;
}

interface SikiThreadLocation {
  title?: string;
  threadUrl: string;
  boardUrl: string;
}

/** 末尾のパス要素（スレッドの識別子）を除いた親のURL。対応外の掲示板の板URLとして使う。 */
function getParentUrl(url: URL): string {
  const segments = url.pathname.split("/").filter(Boolean);
  segments.pop();
  // ふたばのように `/<板>/res/<スレ>.htm` の形なら、スレを束ねる `res` も板のパスに含めない。
  if (segments.at(-1) === "res") segments.pop();
  return `${url.origin}/${segments.map((segment) => `${segment}/`).join("")}`;
}

function getUnknownSiteLocation(location: string): SikiThreadLocation | null {
  let url: URL;
  try {
    url = new URL(location);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  url.hash = "";
  return { threadUrl: url.href, boardUrl: getParentUrl(url) };
}

function getThreadLocation(location: string, options: ParseSikiLogOptions): SikiThreadLocation {
  const page = parseInternalBrowserPage(location);
  if (page?.type === "thread") {
    return {
      title: page.title,
      threadUrl: page.threadUrl,
      boardUrl: getBoardUrlFromThreadUrl(page.threadUrl),
    };
  }

  const unknown = options.allowUnknownLocation ? getUnknownSiteLocation(location) : null;
  if (!unknown) {
    throw new Error("SikiログのlocationからスレッドURLを判定できません");
  }
  return unknown;
}

export function parseSikiLogDocument(
  value: unknown,
  sourceName = "Sikiログ",
  options: ParseSikiLogOptions = {},
): ParsedSikiLog {
  if (!isRecord(value)) {
    throw new Error(`${sourceName}のJSONルートがオブジェクトではありません`);
  }

  const document = value as SikiLogDocument;
  const location = getNonEmptyString(document.location);
  if (!location) {
    throw new Error(`${sourceName}にスレッドのlocationがありません`);
  }

  const rawEntries = document.thread_array;
  if (!Array.isArray(rawEntries)) {
    throw new Error(`${sourceName}にthread_arrayがありません`);
  }

  const page = getThreadLocation(location, options);
  const responses: IRes[] = [];
  let nextFallbackNumber = 1;

  for (const rawEntry of rawEntries) {
    const entry = asSikiLogEntry(rawEntry);
    const body = getString(entry?.body);
    if (!entry || body === null || body.trim() === "") {
      // ページング途中のSikiログには本文未取得の要素が混ざるため、取得済み本文だけを表示する。
      continue;
    }

    const number = getPositiveInteger(entry.num) ?? nextFallbackNumber;
    nextFallbackNumber = Math.max(nextFallbackNumber, number + 1);
    const date = formatSikiTimestamp(entry.timestamp);
    const id = getNonEmptyString(entry.id);
    const name = stripMarkup(getNonEmptyString(entry.mname) ?? "") || "名無し";

    responses.push({
      num: number,
      name,
      mail: getNonEmptyString(entry.mail) ?? "",
      date,
      ...(id ? { id } : {}),
      message: normalizeSikiBody(body),
      other: date,
    });
  }

  if (responses.length === 0) {
    throw new Error(`${sourceName}に表示できる本文がありません`);
  }

  const title = getNonEmptyString(document.title) ?? page.title ?? page.threadUrl;
  const fetchedAt = getPositiveInteger(document.fetchtime);
  return {
    title,
    threadUrl: page.threadUrl,
    boardUrl: page.boardUrl,
    responses,
    ...(fetchedAt ? { fetchedAt } : {}),
  };
}

export async function parseSikiLogFile(file: Pick<File, "name" | "text">): Promise<ParsedSikiLog> {
  let value: unknown;
  try {
    value = JSON.parse(await file.text()) as unknown;
  } catch (error) {
    logger.error("[Sikiログ] JSONの読み込みに失敗しました", { fileName: file.name, error });
    throw new Error(`${file.name}は有効なJSONではありません`, { cause: error });
  }

  return parseSikiLogDocument(value, file.name);
}

/** Sikiログの取り込み形式。複数選択・保存・表示は `importLogFiles` が共通で行う。 */
export const sikiLogImportFormat: LogImportFormat = {
  label: "Sikiログ",
  accept: ".json,application/json",
  queryKey: SIKI_LOG_QUERY_KEY,
  parseFile: parseSikiLogFile,
};
