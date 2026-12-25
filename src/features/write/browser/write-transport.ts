import { isWriteAuthToken, resolveWriteAuthCodeUrl } from "packages/chlib/src/index";
import { createLogger } from "src/app/logger";
import { readRetryAfterMs } from "src/app/platform/rate-limit";
import type { HttpResponse, WriteFormData, WriteFormField } from "src/app/platform/types";
import { createWriteConfirmationPage } from "src/view/browser/utils/write-confirmation";
import {
  classifyWriteResult,
  parseResNumHeader,
  type WriteResultMessage,
} from "src/view/browser/utils/write-result";

// 変更理由: レス投稿とスレ立ては送信先の項目だけが違い、Tauriの直接POST・拡張版のiframe送信・
// 結果ページの判定は同じ経路を使う。片方だけ直して挙動がずれないよう、送信処理をここへまとめる。

const logger = createLogger("write");

/** cs_write.js が ping に対して期待する応答文字列。 */
export const WRITE_IFRAME_PONG_MESSAGE = "write_iframe_pong";

export function parseTauriWriteResult(
  response: HttpResponse,
  fallbackUrl: string,
  expectedAction: string,
  charset: string,
): WriteResultMessage | null {
  const resultDocument = new DOMParser().parseFromString(response.body, "text/html");
  const refreshContent = Array.from(resultDocument.getElementsByTagName("meta"))
    .find((element) => element.httpEquiv?.toLowerCase() === "refresh")
    ?.getAttribute("content");
  const fontText = Array.from(
    resultDocument.getElementsByTagName("font"),
    (font) => font.textContent ?? "",
  ).join("\n");
  const errorCode = Array.from(resultDocument.getElementsByTagName("meta"))
    .find((element) => element.getAttribute("name")?.toLowerCase() === "error_code")
    ?.getAttribute("content")
    ?.trim();

  const result = classifyWriteResult({
    url: response.url || fallbackUrl,
    title: resultDocument.title,
    bodyText: resultDocument.body?.textContent ?? resultDocument.documentElement.textContent ?? "",
    fontText,
    refreshContent: refreshContent ?? undefined,
    errorCode: errorCode || undefined,
  });

  if (result?.type === "success") {
    // 変更理由: エッヂや5chは自分のレス番号を X-Resnum で返す。本文照合より確実なので、
    // あれば成功結果へ載せて自分のレスの判定に使う。
    const resNum = parseResNumHeader(response.headers["x-resnum"]);
    const postPlace = response.headers["x-postplace"];
    return {
      ...result,
      ...(resNum != null ? { resNum } : {}),
      ...(postPlace ? { postPlace } : {}),
    };
  }

  if (result?.type === "confirm") {
    return {
      ...result,
      page: createWriteConfirmationPage(
        response.body,
        response.url || fallbackUrl,
        expectedAction,
        charset,
      ),
    };
  }

  return result;
}

const LOGGED_BODY_LENGTH = 500;

/** 掲示板やその手前のCDNが返すアクセス制限を、次にすべきことがわかる文言にする。 */
function createRateLimitMessage(response: HttpResponse): string {
  const retryAfterMs = readRetryAfterMs(response.headers);
  const waitText = retryAfterMs ? `約${Math.ceil(retryAfterMs / 1000)}秒` : "少し";
  return `アクセス制限中です。${waitText}待ってから送り直してください (HTTP 429)`;
}

export interface TauriWriteRequest {
  action: string;
  charset: string;
  fields: readonly WriteFormField[];
  referer: string;
  /** 送信前にCookieを得るため開くページ。レス投稿はスレ、スレ立ては板を渡す。 */
  bootstrapUrl?: string;
}

export async function submitTauriWrite(
  request: TauriWriteRequest,
  expectedAction: string,
): Promise<WriteResultMessage> {
  const { encodeWriteFields } = await import("src/app/platform/tauri/WriteForm");
  const { fetchTauriWrite } = await import("src/app/platform/tauri/WriteTransport");
  const mail = request.fields.find((field) => field.name === "mail")?.value ?? "";
  const response = await fetchTauriWrite({
    action: request.action,
    bootstrapUrl: request.bootstrapUrl,
    referer: request.referer,
    // eddibbはCookieをメール欄のトークンより優先するため、明示したトークンで再認証するときは古いCookieを送らない。
    excludedCookies: isWriteAuthToken(request.action, mail) ? ["edge-token"] : [],
    body: encodeWriteFields(request.fields, request.charset),
    charset: request.charset,
  });

  if (response.status === 429) {
    // 制限の応答は投稿結果のページではないため、本文から結果を読み取らない。
    logger.error(
      "書き込みがアクセス制限で拒否されました:",
      response.body.slice(0, LOGGED_BODY_LENGTH),
    );
    return { type: "error", message: createRateLimitMessage(response) };
  }

  const result = parseTauriWriteResult(response, request.action, expectedAction, request.charset);
  if (result != null) {
    return result;
  }

  // 何が返ったのかを後から調べられるよう、判定できなかった応答の中身を残す。
  logger.error("書き込み結果を判定できませんでした:", {
    status: response.status,
    body: response.body.slice(0, LOGGED_BODY_LENGTH),
  });
  return {
    type: "error",
    message: `書き込み結果を判定できませんでした (HTTP ${response.status})`,
  };
}

/** Tauri版の書き込み経路を使うかどうか。拡張版ビルドではTauri専用コードを含めない。 */
export function shouldUseTauriWrite(isTauri: boolean): boolean {
  return (typeof __CHLENS_TAURI_BUILD__ === "undefined" || __CHLENS_TAURI_BUILD__) && isTauri;
}

/**
 * 拡張版で、iframe内にフォームを作って掲示板へ送信する。
 * 結果は掲示板側のページに入る content script が postMessage で親へ返す。
 */
export function submitFormInIframe(
  iframe: HTMLIFrameElement,
  formData: WriteFormData,
  onFailure: (message: string) => void,
): void {
  // about:blank をロードしてから iframe の contentDocument にフォームを生成して送信する。
  // 拡張機能内の未配置ファイル（/view/empty.html）に依存すると、ビルド成果物で
  // ERR_FILE_NOT_FOUND になり content script へ投稿結果が通知されないため、
  // 作成元の拡張ページと同一オリジンを継承する about:blank を使う。
  const onLoad = () => {
    iframe.removeEventListener("load", onLoad);
    const doc = iframe.contentDocument;
    if (!doc) {
      logger.error("書き込みフォームのiframe文書を取得できませんでした");
      onFailure("書き込みフォームを初期化できませんでした");
      return;
    }

    const form = doc.createElement("form");
    form.acceptCharset = formData.charset;
    form.action = formData.action;
    form.method = "POST";

    for (const [key, val] of Object.entries(formData.input)) {
      const input = doc.createElement("input");
      input.name = key;
      input.value = val;
      form.appendChild(input);
    }
    for (const [key, val] of Object.entries(formData.textarea)) {
      const ta = doc.createElement("textarea");
      ta.name = key;
      ta.textContent = val;
      form.appendChild(ta);
    }

    doc.body.appendChild(form);
    // prototype 経由で呼ぶことで React が合成したイベントをバイパスする
    Object.getPrototypeOf(form).submit.call(form);
  };

  iframe.addEventListener("load", onLoad);
  iframe.src = "about:blank";
}

/**
 * iframe内の content script から届いた通知を、書き込み結果へ読み替える。
 * ping は送信元へ応答を返し、結果ではないので null を返す。
 */
export function readWriteIframeMessage(
  event: MessageEvent,
  pageUrl: string,
): WriteResultMessage | null {
  const data = event.data as {
    type?: string;
    message?: unknown;
    code?: unknown;
    url?: unknown;
    resNum?: unknown;
    postPlace?: unknown;
  };
  switch (data?.type) {
    case "ping":
      (event.source as Window | null)?.postMessage(WRITE_IFRAME_PONG_MESSAGE, "*");
      return null;
    case "success": {
      // 拡張版はcontent scriptがバックグラウンドから得た X-Resnum を載せてくる。
      // postMessage は誰でも送れるため、正のレス番号と文字列の投稿先だけを受け取る。
      const resNum = parseResNumHeader(
        typeof data.resNum === "number" ? String(data.resNum) : undefined,
      );
      return {
        type: "success",
        message:
          typeof data.message === "number" || typeof data.message === "string"
            ? data.message
            : undefined,
        ...(resNum != null ? { resNum } : {}),
        ...(typeof data.postPlace === "string" && data.postPlace !== ""
          ? { postPlace: data.postPlace }
          : {}),
      };
    }
    case "confirm":
      return { type: "confirm" };
    case "auth-code": {
      // content scriptの認証通知も受け取り、同じ掲示板の認証先だけを案内する。
      const authUrl =
        typeof data.url === "string" ? resolveWriteAuthCodeUrl(data.url, pageUrl) : null;
      if (typeof data.code === "string" && /^\d{6}$/.test(data.code) && authUrl != null) {
        return { type: "auth-code", code: data.code, url: authUrl };
      }
      logger.error("書き込み認証の通知が不正です");
      return { type: "error", message: "認証コードの通知を読み取れませんでした" };
    }
    case "error":
      return {
        type: "error",
        message: typeof data.message === "string" ? data.message : undefined,
      };
    default:
      return null;
  }
}
