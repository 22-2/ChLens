import { createLogger } from "src/app/logger";
import type browser from "webextension-polyfill";

import {
  isGetWriteResultHeadersMessage,
  type WriteResultHeaders,
} from "./write-result-headers-protocol";

// 変更理由: 拡張版の書き込みはiframeでフォームを送るため、結果ページのcontent scriptからは
// 応答ヘッダーが読めない。エッヂや5chが自分のレス番号を返す X-Resnum を使えるよう、
// バックグラウンドでwebRequestから投稿結果のヘッダーだけを控え、結果ページのフレームへ渡す。

const logger = createLogger("platform");

/** 書き込み先のURL。manifestで結果ページへcontent scriptを入れる対象のうち、X-Resnumを返し得るもの。 */
export const WRITE_RESULT_URL_PATTERNS = ["*://*/test/bbs.cgi*"];

// 結果ページの読み込みは数秒で終わるため、取りに来なかった記録はこの時間で捨てる。
const ENTRY_TTL_MS = 60_000;

interface StoredHeaders {
  headers: WriteResultHeaders;
  storedAt: number;
}

type HeaderList = browser.WebRequest.HttpHeaders | undefined;

function findHeader(headers: HeaderList, name: string): string | undefined {
  const value = headers?.find((header) => header.name.toLowerCase() === name)?.value?.trim();
  return value === "" ? undefined : value;
}

export function pickWriteResultHeaders(headers: HeaderList): WriteResultHeaders {
  const resNum = findHeader(headers, "x-resnum");
  const postFrom = findHeader(headers, "x-postfrom");
  const postPlace = findHeader(headers, "x-postplace");
  return {
    ...(resNum != null ? { resNum } : {}),
    ...(postFrom != null ? { postFrom } : {}),
    ...(postPlace != null ? { postPlace } : {}),
  };
}

/** 書き込み結果のヘッダーを、送信したタブとフレームごとに控える。 */
export class WriteResultHeaderStore {
  private readonly entries = new Map<string, StoredHeaders>();

  constructor(private readonly now: () => number = Date.now) {}

  private static key(tabId: number, frameId: number): string {
    return `${tabId}:${frameId}`;
  }

  private removeExpired(): void {
    const expiredBefore = this.now() - ENTRY_TTL_MS;
    for (const [key, entry] of this.entries) {
      if (entry.storedAt < expiredBefore) this.entries.delete(key);
    }
  }

  record(details: browser.WebRequest.OnHeadersReceivedDetailsType): void {
    if (details.method !== "POST" || details.tabId < 0) return;
    this.removeExpired();
    const key = WriteResultHeaderStore.key(details.tabId, details.frameId);
    const headers = pickWriteResultHeaders(details.responseHeaders);
    // 同じフレームの前回の投稿の番号を今回の結果として渡さないよう、ヘッダーが無くても上書きする。
    if (Object.keys(headers).length === 0) {
      this.entries.delete(key);
      return;
    }
    this.entries.set(key, { headers, storedAt: this.now() });
  }

  /** 一度渡した記録は消し、次の投稿の結果と取り違えないようにする。 */
  take(tabId: number, frameId: number): WriteResultHeaders {
    this.removeExpired();
    const key = WriteResultHeaderStore.key(tabId, frameId);
    const entry = this.entries.get(key);
    this.entries.delete(key);
    return entry?.headers ?? {};
  }

  /**
   * 結果ページのcontent scriptからの問い合わせに答える。対象外のメッセージなら undefined を返し、
   * 他のリスナーの応答を邪魔しない。
   */
  handleMessage(
    message: unknown,
    sender: browser.Runtime.MessageSender,
  ): Promise<WriteResultHeaders> | undefined {
    if (!isGetWriteResultHeadersMessage(message)) return undefined;
    const tabId = sender.tab?.id;
    if (tabId == null || sender.frameId == null) {
      logger.error("書き込み結果ヘッダーの問い合わせ元のフレームを特定できませんでした", {
        tabId,
        frameId: sender.frameId,
      });
      return Promise.resolve({});
    }
    return Promise.resolve(this.take(tabId, sender.frameId));
  }
}

/**
 * バックグラウンドの起動時に同期的に呼び、サービスワーカーの再起動後も応答を拾えるようにする。
 *
 * manifestに webRequest の権限がない環境では、webRequest 自体が undefined になる。
 */
export function startWriteResultHeaderCapture(
  webRequest: typeof browser.webRequest | undefined,
  store: WriteResultHeaderStore,
): void {
  // 変更理由: ここで例外になるとサービスワーカーの起動ごと止まり、板やスレの取得を中継する
  // リスナーまで登録されない。失うのは自分のレス番号の特定だけなので、原因をログに残して続ける。
  if (!webRequest) {
    logger.error(
      "webRequest APIを使えないため、書き込み結果のヘッダーから自分のレス番号を特定できません。manifestのpermissionsにwebRequestがあるか確認してください",
      { urls: WRITE_RESULT_URL_PATTERNS },
    );
    return;
  }
  webRequest.onHeadersReceived.addListener(
    (details) => {
      store.record(details);
    },
    { urls: WRITE_RESULT_URL_PATTERNS, types: ["sub_frame"] },
    ["responseHeaders"],
  );
}
