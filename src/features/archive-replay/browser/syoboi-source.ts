import { platform } from "src/app/platform";
import { isRateLimited } from "src/app/platform/rate-limit";

import type { ProgramBroadcast, ProgramWork } from "../domain/broadcast-schedule";
import { createRequestPacer, type RequestPacer } from "./request-pacer";

const ORIGIN = "https://cal.syoboi.jp/";
// 個人運営のサイトなので、続けて読むときは間隔を空ける。
const requestPacer = createRequestPacer(1_000);

const SEARCH_LIMIT = "15";
/** 本放送のある作品の区分（アニメ、終了・再放送のアニメ、特撮、テレビ）。 */
const SERIES_CATEGORIES = new Set(["1", "10", "4", "3"]);
const RERUN_FLAG = 8;
/** 番組データがないことを示す、応答の中の処理結果コード。 */
const NOT_FOUND = "404";

export interface SyoboiFetchOptions {
  signal?: AbortSignal;
  pacer?: RequestPacer;
}

/** 作品名で作品を検索する。題名の検索はdb.phpになく、公式の説明がjson.phpを案内している。 */
export async function searchSyoboiWorks(
  name: string,
  options: SyoboiFetchOptions = {},
): Promise<ProgramWork[]> {
  return parseSyoboiWorks(
    await request("json.php", { Req: "TitleSearch", Search: name, Limit: SEARCH_LIMIT }, options),
  );
}

/** 作品の指定した話数の放送を、全ての局について調べる。 */
export async function fetchSyoboiBroadcasts(
  workId: string,
  episode: number,
  options: SyoboiFetchOptions = {},
): Promise<ProgramBroadcast[]> {
  return parseSyoboiBroadcasts(
    await request(
      "db.php",
      {
        Command: "ProgLookup",
        TID: workId,
        Count: String(episode),
        Fields: "StTime,EdTime,Flag,Deleted,ChID",
      },
      options,
    ),
  );
}

async function request(
  path: string,
  params: Record<string, string>,
  { signal, pacer = requestPacer }: SyoboiFetchOptions,
): Promise<string> {
  if (isRateLimited(ORIGIN)) {
    throw new Error("番組データのアクセス制限中です。しばらく待ってください");
  }
  const url = new URL(path, ORIGIN);
  url.search = new URLSearchParams(params).toString();
  const response = await pacer.run(
    () => platform.http.fetch(url.href, { mimeType: "text/plain; charset=utf-8", timeout: 15_000 }),
    signal,
  );
  if (response.status !== 200) {
    throw new Error(`番組データを取得できませんでした (HTTP ${response.status})`);
  }
  return response.body;
}

export function parseSyoboiWorks(body: string): ProgramWork[] {
  const data: unknown = JSON.parse(body);
  if (!isRecord(data) || !("Titles" in data)) {
    throw new Error("番組データの検索結果の形式を解析できませんでした");
  }
  // 一致する作品がないときは、空の一覧ではなくnullが返る。
  if (data.Titles === null) return [];
  if (!isRecord(data.Titles)) {
    throw new Error("番組データの検索結果の形式を解析できませんでした");
  }
  return Object.values(data.Titles).map((value) => {
    if (!isRecord(value) || typeof value.TID !== "string" || typeof value.Title !== "string") {
      throw new Error("番組データの作品の形式を解析できませんでした");
    }
    return {
      id: value.TID,
      title: value.Title,
      shortTitle: typeof value.ShortTitle === "string" ? value.ShortTitle : "",
      isSeries: typeof value.Cat === "string" && SERIES_CATEGORIES.has(value.Cat),
    };
  });
}

export function parseSyoboiBroadcasts(body: string): ProgramBroadcast[] {
  const document = new DOMParser().parseFromString(body, "text/xml");
  // HTTPの状態が200でも、処理の失敗は応答の中のコードで示される。
  const code = document.querySelector("Result > Code")?.textContent;
  if (code === NOT_FOUND) return [];
  if (code !== "200") {
    const message = document.querySelector("Result > Message")?.textContent;
    throw new Error(`番組データの放送時刻を取得できませんでした: ${message || "形式が不正です"}`);
  }
  return Array.from(document.querySelectorAll("ProgItem"))
    .filter((item) => readField(item, "Deleted") !== "1")
    .map((item) => ({
      channelId: Number(readField(item, "ChID")),
      startAt: parseJapanTime(readField(item, "StTime")),
      endAt: parseJapanTime(readField(item, "EdTime")),
      isRerun: (Number(readField(item, "Flag")) & RERUN_FLAG) !== 0,
    }));
}

function readField(item: Element, name: string): string {
  const value = item.querySelector(name)?.textContent;
  if (!value) throw new Error(`番組データの放送に${name}がありません`);
  return value;
}

function parseJapanTime(value: string): number {
  const time = Date.parse(`${value.replace(" ", "T")}+09:00`);
  if (Number.isNaN(time)) throw new Error(`番組データの放送時刻を読めませんでした: ${value}`);
  return time;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
