// 結果ページのcontent scriptとバックグラウンドの間で使う型。content scriptへ
// ロガーやwebRequestの処理を持ち込まないよう、本体と分けておく。

export const GET_WRITE_RESULT_HEADERS_MESSAGE = "get-write-result-headers";

/** 結果ページのcontent scriptがバックグラウンドへ送る問い合わせ。 */
export interface GetWriteResultHeadersMessage {
  type: typeof GET_WRITE_RESULT_HEADERS_MESSAGE;
}

/** 投稿結果を示す応答ヘッダー。値は掲示板が返した文字列のまま。 */
export interface WriteResultHeaders {
  resNum?: string;
  postFrom?: string;
  postPlace?: string;
}

export function isGetWriteResultHeadersMessage(
  message: unknown,
): message is GetWriteResultHeadersMessage {
  return (
    typeof message === "object" &&
    message !== null &&
    (message as { type?: unknown }).type === GET_WRITE_RESULT_HEADERS_MESSAGE
  );
}
