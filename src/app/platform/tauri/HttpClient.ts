import { invoke } from "@tauri-apps/api/core";
import { createLogger } from "src/app/logger";
import { decodeBase64, decodeBase64ArrayBuffer, encodeBase64 } from "src/app/platform/binary";
import { getHttpsMode } from "src/app/platform/https-mode";
import { recordRateLimit } from "src/app/platform/rate-limit";
import type {
  BinaryHttpResponse,
  HttpClient,
  HttpRequestOptions,
  HttpResponse,
} from "src/app/platform/types";

const logger = createLogger("platform");

interface SharedHttpResponse {
  status: number;
  headers: Record<string, string>;
  bodyBase64: string;
  url: string;
}

function extractCharset(mimeType: string | undefined): string | null {
  const charset = /charset=([^\s;]+)/i.exec(mimeType ?? "")?.[1];
  return charset?.toLowerCase() === "x-sjis" ? "Shift_JIS" : (charset ?? null);
}

function decodeText(bytes: Uint8Array, mimeType: string | undefined): string {
  try {
    return new TextDecoder(extractCharset(mimeType) ?? "utf-8").decode(bytes);
  } catch (error) {
    logger.error("Tauri共有HTTP応答のデコードに失敗しました:", error);
    return new TextDecoder().decode(bytes);
  }
}

/**
 * Rust側の失敗は文字列で届く。呼び出し側は `instanceof Error` で理由を読むため、Errorへそろえる。
 * そろえないと、画面には理由のない定型文だけが出る。
 */
async function invokeRequest(request: Record<string, unknown>): Promise<SharedHttpResponse> {
  try {
    return await invoke<SharedHttpResponse>("shared_http_request", { request });
  } catch (error) {
    throw error instanceof Error ? error : new Error(String(error), { cause: error });
  }
}

async function request(url: string, options: HttpRequestOptions = {}): Promise<SharedHttpResponse> {
  const response = await invokeRequest({
    url,
    method: options.method,
    headers: options.headers,
    body: typeof options.body === "string" ? options.body : undefined,
    bodyBase64:
      options.body instanceof ArrayBuffer ? encodeBase64(new Uint8Array(options.body)) : undefined,
    timeout: options.timeout,
    mimeType: options.mimeType,
    // Rust側からは設定を読めないため、このウィンドウで選んだ方針を要求に添える。
    httpsMode: options.httpsMode ?? getHttpsMode(),
  });
  recordRateLimit(url, response);
  return response;
}

export async function fetchTauriBinary(
  url: string,
  options: HttpRequestOptions = {},
): Promise<BinaryHttpResponse> {
  const response = await request(url, options);
  return {
    ...response,
    body: decodeBase64ArrayBuffer(response.bodyBase64),
  };
}

export const TauriHttpClient: HttpClient = {
  async fetch(url: string, options: HttpRequestOptions = {}): Promise<HttpResponse> {
    const safeOptions = {
      ...options,
      ...(options.headers
        ? {
            headers: Object.fromEntries(
              Object.entries(options.headers).map(([key, value]) => [
                key,
                key.toLowerCase() === "authorization" || key.toLowerCase() === "cookie"
                  ? "[redacted]"
                  : value,
              ]),
            ),
          }
        : {}),
      ...(options.body != null ? { body: "[redacted]" } : {}),
    };
    logger.debug("Fetching: " + url, safeOptions);
    const response = await request(url, options);
    logger.debug("Response status: " + response.status);

    return {
      status: response.status,
      headers: response.headers,
      body: decodeText(decodeBase64(response.bodyBase64), options.mimeType),
      url: response.url,
    };
  },

  fetchBinary: fetchTauriBinary,

  // 変更理由: rate-limit.ts の記録は後回しにできる取得を控えるための目安で、上限も既定値も違う。
  // 要求を実際に待たせているRust側の期限を使い、画面の残り秒数と再開の時刻を一致させる。
  getRateLimitRemainingMs: (url) => invoke<number>("http_rate_limit_remaining_ms", { url }),

  async setupWriteHeaders(_formAction: string): Promise<void> {
    // Tauri版の書き込みは専用のRust transportがヘッダーを生成するため、
    // 通常のHTTPクライアントへ書き込み用の状態を持ち込まない。
  },
};
