import { createLogger } from "src/app/logger";
import { isRateLimited } from "src/app/platform/rate-limit";

import {
  parseProgramMarkerSymbol,
  PROGRAM_MARKER_SYMBOLS,
  type ProgramMarkerPost,
} from "../domain/program-markers";

const logger = createLogger("archive-replay");

const JIKKYO_API = "https://jikkyo.tsukumijima.net/api/kakolog/";
const STORE_NAME = "ArchiveReplayJikkyoMarkers";
const RECORD_VERSION = 1;
/** 開始日時を少し直しただけで取得し直さないよう、この単位に広げて読む。 */
const RANGE_UNIT_MS = 10 * 60_000;
/** 過去ログは遅れて集められるため、終わって間もない放送は欠けている可能性があり、保存しない。 */
const SETTLED_AFTER_MS = 60 * 60_000;

/** 1局・1区間分の、記号だけの書き込み。 */
export interface JikkyoMarkerLog {
  startAt: number;
  endAt: number;
  /** 記号以外も含むコメントの総数。0件と、目印がないだけの場合を区別する。 */
  commentCount: number;
  posts: readonly ProgramMarkerPost[];
}

// 保存するのは記号の種類・時刻・連番だけで、コメントの本文と投稿者IDは残さない。
// platformのオブジェクトストアは、どの環境でもキーを "url" という項目で持つ。
interface StoredMarkerLog extends JikkyoMarkerLog {
  url: string;
  version: typeof RECORD_VERSION;
  channelId: string;
}

/**
 * 指定した局・時間のニコニコ実況から、記号だけの書き込みを読む。
 * 個人運営の非公式APIなので、一度読めた範囲は端末内の記録を使い、同じ要求を繰り返さない。
 */
export async function loadJikkyoMarkerLog(
  channelId: string,
  startAt: number,
  endAt: number,
): Promise<JikkyoMarkerLog> {
  const range = {
    startAt: Math.floor(startAt / RANGE_UNIT_MS) * RANGE_UNIT_MS,
    endAt: Math.ceil(endAt / RANGE_UNIT_MS) * RANGE_UNIT_MS,
  };
  const saved = await findSavedLog(channelId, startAt, endAt);
  if (saved) return saved;
  const log = await fetchLog(channelId, range.startAt, range.endAt);
  if (log.commentCount > 0 && Date.now() - range.endAt >= SETTLED_AFTER_MS) {
    await saveLog(channelId, log);
  }
  return log;
}

async function getPlatform() {
  // platformは読み込み時に拡張機能APIへ触れるため、使うときだけ読み込む。
  return (await import("src/app/platform")).platform;
}

async function findSavedLog(
  channelId: string,
  startAt: number,
  endAt: number,
): Promise<JikkyoMarkerLog | null> {
  try {
    const store = (await getPlatform()).storage.getStore(STORE_NAME);
    for (const value of await store.getAll()) {
      if (!isStoredLog(value)) {
        logger.error("ニコニコ実況の目印の記録の形式が違うため、読み飛ばしました", { value });
        continue;
      }
      if (value.channelId === channelId && value.startAt <= startAt && value.endAt >= endAt) {
        return value;
      }
    }
  } catch (error) {
    // 記録は通信を減らすためのもので、読めなくても取得すれば続けられる。
    logger.error("ニコニコ実況の目印の記録を読めませんでした", error);
  }
  return null;
}

async function saveLog(channelId: string, log: JikkyoMarkerLog): Promise<void> {
  const record: StoredMarkerLog = {
    url: `${channelId}:${log.startAt}:${log.endAt}`,
    version: RECORD_VERSION,
    channelId,
    ...log,
  };
  try {
    await (await getPlatform()).storage.getStore(STORE_NAME).put(record);
  } catch (error) {
    logger.error("ニコニコ実況の目印を記録できませんでした", error);
  }
}

async function fetchLog(
  channelId: string,
  startAt: number,
  endAt: number,
): Promise<JikkyoMarkerLog> {
  if (isRateLimited(JIKKYO_API)) {
    throw new Error("ニコニコ実況の過去ログのアクセス制限中です。しばらく待ってください");
  }
  const url = new URL(channelId, JIKKYO_API);
  url.search = new URLSearchParams({
    starttime: String(startAt / 1_000),
    endtime: String(endAt / 1_000),
    format: "json",
  }).toString();
  const response = await (
    await getPlatform()
  ).http.fetch(url.href, { mimeType: "application/json; charset=utf-8", timeout: 30_000 });
  if (response.status !== 200) {
    throw new Error(`ニコニコ実況の過去ログを取得できませんでした (HTTP ${response.status})`);
  }
  return { startAt, endAt, ...parseJikkyoMarkerPosts(response.body) };
}

/** 過去ログAPIの応答から、記号だけの書き込みを取り出す。 */
export function parseJikkyoMarkerPosts(
  body: string,
): Pick<JikkyoMarkerLog, "commentCount" | "posts"> {
  const data: unknown = JSON.parse(body);
  if (isRecord(data) && typeof data.error === "string") {
    throw new Error(`ニコニコ実況の過去ログを取得できませんでした: ${data.error}`);
  }
  if (!isRecord(data) || !Array.isArray(data.packet)) {
    throw new Error("ニコニコ実況の過去ログの応答形式を解析できませんでした");
  }
  const people = new Map<string, number>();
  const posts: ProgramMarkerPost[] = [];
  let commentCount = 0;
  for (const item of data.packet as unknown[]) {
    const chat = isRecord(item) ? item.chat : undefined;
    // 削除されたコメントには本文がない。
    if (!isRecord(chat) || typeof chat.content !== "string") continue;
    commentCount += 1;
    const symbol = parseProgramMarkerSymbol(chat.content);
    if (!symbol) continue;
    const at = Number(chat.date) * 1_000 + Number(chat.date_usec ?? 0) / 1_000;
    if (!Number.isFinite(at) || typeof chat.user_id !== "string") {
      logger.error("ニコニコ実況のコメントの日時か投稿者を読めませんでした", { chat });
      continue;
    }
    const person = people.get(chat.user_id) ?? people.size;
    people.set(chat.user_id, person);
    posts.push({ symbol, at, person });
  }
  return { commentCount, posts };
}

function isStoredLog(value: unknown): value is StoredMarkerLog {
  return (
    isRecord(value) &&
    value.version === RECORD_VERSION &&
    typeof value.url === "string" &&
    typeof value.channelId === "string" &&
    Number.isFinite(value.startAt) &&
    Number.isFinite(value.endAt) &&
    Number.isFinite(value.commentCount) &&
    Array.isArray(value.posts) &&
    value.posts.every(isMarkerPost)
  );
}

function isMarkerPost(value: unknown): value is ProgramMarkerPost {
  return (
    isRecord(value) &&
    (PROGRAM_MARKER_SYMBOLS as readonly unknown[]).includes(value.symbol) &&
    Number.isFinite(value.at) &&
    Number.isFinite(value.person)
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
