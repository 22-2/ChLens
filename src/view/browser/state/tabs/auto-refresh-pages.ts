import {
  getPageTypeDefinitionByType,
  getPageViewStateKey,
} from "src/view/browser/page-type-definitions";
import { getCurrentPage, type Page, type Tab } from "src/view/browser/types";

// 変更理由: スレ一覧が既読通知の発生元を判定するときも、画面側と同じURL正規化を使う。
export function getAutoRefreshThreadPageKey(threadUrl: string): string {
  return getPageViewStateKey({ type: "thread", title: "", threadUrl });
}

export function getAutoRefreshPageKey(page: Page): string | null {
  // 変更理由: 自動更新・表示状態・手動更新が同じページを別々のキー書式で識別していたため、
  // ページキーの組み立てはgetPageViewStateKeyへ一本化し、ここでは対象ページの判定だけを行う。
  return getPageTypeDefinitionByType(page.type).autoRefreshable ? getPageViewStateKey(page) : null;
}

export function isAutoRefreshEnabledForPage(tab: Tab, page: Page): boolean {
  const pageKey = getAutoRefreshPageKey(page);
  return pageKey != null && tab.autoRefreshEnabled && tab.autoRefreshPageKey === pageKey;
}

export function isAutoRefreshStoppedForPage(tab: Tab, page: Page): boolean {
  const pageKey = getAutoRefreshPageKey(page);
  return pageKey != null && tab.autoRefreshStoppedPageKey === pageKey;
}

export function isNextThreadWaitingForPage(tab: Tab, page: Page): boolean {
  const pageKey = getAutoRefreshPageKey(page);
  return pageKey != null && tab.nextThreadWaitPageKey === pageKey;
}

export function resetAutoRefreshState<
  T extends {
    autoRefreshEnabled: boolean;
    autoRefreshPageKey: string | null;
    autoRefreshStoppedPageKey?: string | null;
    nextThreadWaitPageKey?: string | null;
  },
>(tab: T): T {
  return {
    ...tab,
    // 変更理由: 自動更新は現在表示しているページだけの一時状態とし、
    // 別ページへ移動した後に意図せず再開しないよう共通ヘルパで必ず解除する。
    autoRefreshEnabled: false,
    autoRefreshPageKey: null,
    // 変更理由: 停止キーは今のページだけに属する一時状態なので、通常遷移へ持ち越さない。
    autoRefreshStoppedPageKey: null,
    // 変更理由: 次スレ待機も今のページの探索待ちなので、別ページへ移ったら持ち越さない。
    nextThreadWaitPageKey: null,
  };
}

/**
 * タブ内でページを移った後の自動更新の結び付きを整える。
 *
 * 変更理由: 以前は別ページへ移るたびに自動更新を解除していたため、実況中のスレから
 * スレ一覧を覗いて戻るだけで自動更新が切れていた。自動更新はページキーに結び付いており、
 * 結び付いたページ以外では動かないので、スレ一覧などの別種のページにいる間は結び付きを残し、
 * 同じスレへ戻ったら（履歴の戻る・一覧から開き直すのどちらでも）再開させる。
 * 同じ種類の別ページ（別のスレなど）を開いたら、前のページの状態は使わないので解除する。
 */
export function settleAutoRefreshAfterPageChange(tab: Tab): Tab {
  const nextPage = getCurrentPage(tab);
  const nextKey = getPageViewStateKey(nextPage);
  const sameTypePrefix = `${nextPage.type}:`;
  const keepUnlessReplaced = (key: string | null | undefined): string | null => {
    if (key == null) return null;
    const isReplacedBySameTypePage = key !== nextKey && key.startsWith(sameTypePrefix);
    return isReplacedBySameTypePage ? null : key;
  };
  const autoRefreshPageKey = keepUnlessReplaced(tab.autoRefreshPageKey);
  return {
    ...tab,
    autoRefreshEnabled: tab.autoRefreshEnabled && autoRefreshPageKey != null,
    autoRefreshPageKey,
    autoRefreshStoppedPageKey: keepUnlessReplaced(tab.autoRefreshStoppedPageKey),
    nextThreadWaitPageKey: keepUnlessReplaced(tab.nextThreadWaitPageKey),
  };
}
