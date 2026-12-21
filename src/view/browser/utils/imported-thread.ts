import type { IRes } from "src/service-container/interfaces";
import type { ThreadPage } from "src/view/browser/types";

/** ファイルから読み込んだスレッドの本文。通信で再取得できないため、メモリ上に保持する。 */
export interface ImportedThread {
  title: string;
  responses: IRes[];
}

/** 取り込み形式ごとの解析結果。元のスレッドURL（datは架空URL）を併せて持つ。 */
export interface ParsedImportedLog extends ImportedThread {
  threadUrl: string;
  /** 板を特定できる形式だけが持つ。datのように板を持たないログは省略し、空の板URLで保存する。 */
  boardUrl?: string;
  /** 元のアプリが本文を取得した時刻（ミリ秒）。分かる形式だけが持ち、ログ一覧の並び順に使う。 */
  fetchedAt?: number;
}

// 旧版のSikiログタブが復元されても読み込み済みとして扱えるよう、既知のキーはすべて残す。
const IMPORTED_THREAD_QUERY_KEYS = ["read_crx_siki", "read_crx_dat"] as const;

const importedThreads = new Map<string, ImportedThread>();

/**
 * 本文から決まる短い識別子を作る（cyrb53）。
 * 変更理由: 取り込んだログはログDBへ保存し、次回起動後もログ一覧から開き直せるようにするため、
 * 開くたびに変わる連番ではなく、同じ内容なら同じ値になる識別子をURLへ付ける。
 */
function hashImportedContent(imported: ImportedThread): string {
  return hashImportedText(JSON.stringify([imported.title, imported.responses]));
}

/** 文字列から決まる短い識別子。スレ単位の識別子を作るときにも使う。 */
export function hashImportedText(text: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    h1 = Math.imul(h1 ^ code, 2654435761);
    h2 = Math.imul(h2 ^ code, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

function copyImportedThread(imported: ImportedThread): ImportedThread {
  return {
    title: imported.title,
    responses: imported.responses.map((response) => ({ ...response })),
  };
}

/** 取り込み本文をメモリへ保持する。ログDBから読み戻した本文の登録にも使う。 */
export function rememberImportedThread(threadUrl: string, imported: ImportedThread): void {
  importedThreads.set(threadUrl, copyImportedThread(imported));
}

/**
 * 取り込みログの保存キーになるURLを作る。識別子の違いだけが別のログとして扱われる。
 * 変更理由: フォルダの一括取り込みは、同じスレの版違い（レスが増えた版など）を
 * 1件のログへ集約したいので、本文のハッシュではなくスレ単位の識別子を渡せるようにした。
 */
export function buildImportedThreadUrl(
  queryKey: string,
  threadUrl: string,
  identity: string,
): string {
  const importedUrl = new URL(threadUrl);
  importedUrl.searchParams.set(queryKey, identity);
  return importedUrl.href;
}

export function registerImportedThread(
  queryKey: string,
  threadUrl: string,
  imported: ImportedThread,
): ThreadPage {
  // 同じスレの別ファイルは別のタブ・別のログとして開けるよう、本文の識別子をクエリへ付ける。
  // 同じファイルを取り込み直した場合は同じURLになり、ログDBの同じ項目を上書きする。
  const page: ThreadPage = {
    type: "thread",
    title: imported.title,
    threadUrl: buildImportedThreadUrl(queryKey, threadUrl, hashImportedContent(imported)),
  };

  rememberImportedThread(page.threadUrl, imported);
  return page;
}

export function isImportedThreadUrl(threadUrl: string): boolean {
  try {
    const { searchParams } = new URL(threadUrl);
    return IMPORTED_THREAD_QUERY_KEYS.some((key) => searchParams.has(key));
  } catch {
    return false;
  }
}

export function getImportedThread(threadUrl: string): ImportedThread | null {
  const imported = importedThreads.get(threadUrl);
  return imported ? copyImportedThread(imported) : null;
}
