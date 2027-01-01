import { createLogger } from "src/app/logger";
import {
  GET_WRITE_RESULT_HEADERS_MESSAGE,
  type GetWriteResultHeadersMessage,
  type WriteResultHeaders,
} from "src/app/platform/browser/write-result-headers-protocol";
import {
  isTargetContentScriptUrl,
  normalizeContentScriptTargetUrl,
} from "src/content-scripts/url-targets";
import {
  classifyWriteResult,
  isWriteResultPageUrl,
  parseResNumHeader,
  type WriteResultMessage,
} from "src/view/browser/utils/write-result";
import browser from "webextension-polyfill";

const logger = createLogger("write");

const BUTTON_IDS = {
  open: "36e5cda5",
  close: "92a5da13",
} as const;

const STYLES = {
  container: `
    position: fixed;
    right: 10px;
    top: 60px;
    background-color: rgba(255,255,255,0.8);
    color: #000;
    border: 1px solid black;
    border-radius: 4px;
    padding: 5px;
    font-size: 14px;
    font-weight: normal;
    z-index: 255;
  `,
  clickable: "cursor: pointer;",
  underline: "text-decoration: underline;",
  closeButton: "display: inline-block; margin-left: 5px;",
} as const;

const WRITE_RESULT_CONFIRM_DELAY_MS = 6_000;

/** 外部のアプリが「ChLensで開く」と示すためにスレッドURLの末尾へ付ける目印。 */
const HANDOFF_HASH = "#chlens";

type ViewerTargets = {
  targetUrl: string;
  viewerUrl: string;
};

function getWritePageText(): string {
  // タイトルは別項目で判定するため、本文へ重ねて混ぜて拒否理由を隠さない。
  const texts: string[] = [];
  const bodyText =
    document.body?.innerText ??
    document.body?.textContent ??
    document.documentElement.textContent ??
    "";
  if (bodyText !== "") {
    texts.push(bodyText);
  }

  return texts.join("\n");
}

function getRefreshContent(): string | undefined {
  const meta = Array.from(document.getElementsByTagName("meta")).find(
    (element) => element.httpEquiv?.toLowerCase() === "refresh",
  );
  return meta?.getAttribute("content") ?? undefined;
}

function postWriteResult(message: WriteResultMessage): void {
  if (window.parent === window) {
    return;
  }

  window.parent.postMessage(message, "*");
}

type WriteSuccessMessage = Extract<WriteResultMessage, { type: "success" }>;

/**
 * 変更理由: 結果ページからは応答ヘッダーが読めないため、バックグラウンドが控えた
 * X-Resnum / X-PostPlace を受け取り、自分のレスを番号で特定できるよう成功通知へ載せる。
 * 取れなくても投稿自体は成功しているので、ログを残して本文照合用の通知だけ送る。
 */
async function withWriteResultHeaders(result: WriteSuccessMessage): Promise<WriteSuccessMessage> {
  let headers: WriteResultHeaders;
  try {
    const request: GetWriteResultHeadersMessage = { type: GET_WRITE_RESULT_HEADERS_MESSAGE };
    headers =
      ((await browser.runtime.sendMessage(request)) as WriteResultHeaders | undefined) ?? {};
  } catch (error: unknown) {
    logger.error("書き込み結果のヘッダーを取得できませんでした:", error);
    return result;
  }

  const resNum = parseResNumHeader(headers.resNum);
  return {
    ...result,
    ...(resNum != null ? { resNum } : {}),
    ...(headers.postPlace ? { postPlace: headers.postPlace } : {}),
  };
}

export function notifyWriteResult(): void {
  const result = classifyWriteResult({
    url: window.location.href,
    title: document.title,
    bodyText: getWritePageText(),
    // 強調された拒否理由を本文と分け、案内文全体より優先して表示できるようにする。
    fontText: Array.from(
      document.getElementsByTagName("font"),
      (font) => font.textContent ?? "",
    ).join("\n"),
    refreshContent: getRefreshContent(),
    // 拡張版でも認証エラーの種別を渡し、Tauri版と同じ認証コード案内を利用する。
    errorCode: document.querySelector('meta[name="error_code"]')?.getAttribute("content")?.trim(),
  });
  if (result == null) {
    return;
  }

  if (result.type === "confirm") {
    // 変更理由: 確認ページはユーザー操作の余地を残す必要があるので、
    // 即通知せず少し待ってから親へ状態を返す。
    window.setTimeout(() => {
      postWriteResult(result);
    }, WRITE_RESULT_CONFIRM_DELAY_MS);
    return;
  }

  if (result.type === "success") {
    void withWriteResultHeaders(result).then(postWriteResult);
    return;
  }

  postWriteResult(result);
}

export function createViewerTargets(currentUrl: string): ViewerTargets {
  // 変更理由: 左クリックは background へ元ページURL、補助クリックは拡張ページURLを使うため、
  // 同じ正規化済みURLから両方を組み立てて取り違えを防ぐ。
  const targetUrl = normalizeContentScriptTargetUrl(currentUrl);
  const baseUrl = browser.runtime.getURL("/view/index.html");
  return {
    targetUrl,
    viewerUrl: `${baseUrl}?q=${encodeURIComponent(targetUrl)}`,
  };
}

function openViewerInNewTab(targetUrl: string): void {
  // 変更理由: background 側は受け取ったURLを index.html?q=... に包み直すので、
  // ここで拡張ページURLを渡すと二重ラップになり目的のページを開けなくなる。
  // open-in-new-viewer-tab を使うことで、既存ビューアータブがある場合は
  // そのタブを上書きせず新しい専ブラタブとして開く。
  void browser.runtime.sendMessage({
    type: "open-in-new-viewer-tab",
    url: targetUrl,
  });
}

/**
 * 目印付きで開かれたページをChLensへ引き渡す。
 *
 * 変更理由: 通常のWebページは拡張機能の画面を直接開けないため、掲示板のページを経由して受け取る。
 */
export function handOffToViewer(): void {
  if (window.location.hash !== HANDOFF_HASH) return;
  // 引き渡し後は送信元のタブを閉じる。埋め込みフレームから受けると、無関係な親ページごと閉じてしまう。
  if (window.parent !== window) return;

  const url = new URL(window.location.href);
  url.hash = "";
  // manifestの複数の指定で同じページに2回注入されても、二重に開かないよう先に目印を消す。
  // 開けずにページが残った場合も、再読み込みで引き渡しを繰り返さず普通のページとして読める。
  window.history.replaceState(window.history.state, "", url.href);
  openViewerInNewTab(normalizeContentScriptTargetUrl(url.href));
}

function createButton(id: string, text: string, additionalStyles = ""): HTMLSpanElement {
  const button = document.createElement("span");
  button.id = id;
  button.textContent = text;
  button.style.cssText = STYLES.clickable + additionalStyles;
  return button;
}

function createContainer(): HTMLDivElement {
  const container = document.createElement("div");
  container.style.cssText = STYLES.container;

  const openButton = createButton(BUTTON_IDS.open, "chlens で開く", STYLES.underline);
  const closeButton = createButton(BUTTON_IDS.close, " x", STYLES.closeButton);

  container.appendChild(openButton);
  container.appendChild(closeButton);

  return container;
}

function openLink(url: string, button: 0 | 1 | 2, ctrlKey: boolean, shiftKey: boolean): void {
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.dispatchEvent(new MouseEvent("click", { button, ctrlKey, shiftKey }));
}

function handleMouseDown(event: MouseEvent, viewerTargets: ViewerTargets): void {
  const target = event.target;
  if (!(target instanceof HTMLElement)) {
    return;
  }

  if (target.id === BUTTON_IDS.open) {
    if (event.button === 0 && !event.ctrlKey && !event.shiftKey) {
      openViewerInNewTab(viewerTargets.targetUrl);
      return;
    }

    openLink(viewerTargets.viewerUrl, event.button as 0 | 1 | 2, event.ctrlKey, event.shiftKey);
    return;
  }

  if (target.id === BUTTON_IDS.close) {
    const parent = target.parentElement;
    if (parent && parent.parentElement) {
      parent.parentElement.removeChild(parent);
    }
  }
}

function init(): void {
  const currentUrl = window.location.href;

  if (isWriteResultPageUrl(currentUrl)) {
    notifyWriteResult();
    return;
  }

  if (!isTargetContentScriptUrl(currentUrl)) {
    return;
  }

  // 引き渡しに失敗したときに手で開き直せるよう、ボタンは引き渡した場合も表示する。
  handOffToViewer();

  // 同一フレームに複数回インジェクトされた場合にボタンとリスナーが重複するのを防ぐ
  if (document.getElementById(BUTTON_IDS.open)) {
    return;
  }

  const viewerTargets = createViewerTargets(currentUrl);
  const container = createContainer();

  document.body.addEventListener("mousedown", (event) => {
    handleMouseDown(event, viewerTargets);
  });

  document.body.appendChild(container);
}

init();
