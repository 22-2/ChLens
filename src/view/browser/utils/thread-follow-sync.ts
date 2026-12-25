import { createLogger } from "src/app/logger";

const logger = createLogger("view/browser");

export interface ThreadFollow {
  fromThreadUrl: string;
  toThreadUrl: string;
}

const listeners = new Set<(follow: ThreadFollow) => void>();

/**
 * 次スレ・本流スレへ移ったことを、スレに紐づく状態を持つ部品（書き込みの下書きなど）へ知らせる。
 *
 * 変更理由: 購読側がURLの変化だけを見ると、利用者が別のスレへ切り替えた場合と区別できず、
 * 無関係なスレへ下書きを持ち込んでしまう。タブの更新と同じ描画で反映できるよう同期で呼ぶ。
 */
export function notifyThreadFollowed(follow: ThreadFollow): void {
  for (const listener of listeners) {
    try {
      listener(follow);
    } catch (error) {
      // 購読側の失敗でスレの移動自体を止めない。
      logger.error("次スレへの移動の通知に失敗しました:", error);
    }
  }
}

export function subscribeThreadFollowed(listener: (follow: ThreadFollow) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
