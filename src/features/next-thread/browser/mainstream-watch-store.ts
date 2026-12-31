export const MAINSTREAM_WATCH_GRACE_PERIOD_MS = 15_000;
export const MAINSTREAM_WATCH_DURATION_MS = 60_000;

export interface MainstreamWatchState {
  /**
   * - auto-move: 自動移動の直後。
   * - opened: 利用者が自分で開いたスレ。移動の前に確認を出す。
   * - live: 実況中に、上の2つの期限が過ぎたあとも続ける監視。期限はなく、画面の外には保存しない。
   */
  origin: "auto-move" | "opened" | "live";
  boardUrl: string;
  originalThreadUrl: string;
  originalThreadTitle: string;
  currentThreadUrl: string;
  startedAt: number;
}

/**
 * - watching: 監視中。期限内なら、画面が作り直されても続きから監視する。
 * - done: 監視を終えた。自動更新を入れ直すまで再開しない。
 * - dismissed: 利用者が移動を取り消した、または本流へ移った元のスレ。入れ直しても再開しない。
 */
type MainstreamWatchRecord =
  | { status: "watching"; state: MainstreamWatchState }
  | { status: "done" | "dismissed" };

/**
 * 本流監視の状態を、監視するスレのURLごとに保持する。
 *
 * 変更理由: 次スレへ移るとタブの履歴位置とURLが変わり、スレ画面ごと作り直される。
 * 監視の状態をフックの state だけに持つと移動した瞬間に消えるため、画面の外に置く。
 * タブIDではなくURLをキーにするのは、固定タブからの移動では次スレが別のタブで開き、
 * 元のタブのIDでは移動先から監視を読み直せないため。
 */
const records = new Map<string, MainstreamWatchRecord>();

export function getMainstreamWatchDeadline(state: MainstreamWatchState): number {
  return state.startedAt + MAINSTREAM_WATCH_GRACE_PERIOD_MS + MAINSTREAM_WATCH_DURATION_MS;
}

/** 期限内の監視があれば返す。 */
export function readActiveMainstreamWatch(threadUrl: string): MainstreamWatchState | null {
  const record = records.get(threadUrl);
  if (record?.status !== "watching") return null;
  return Date.now() < getMainstreamWatchDeadline(record.state) ? record.state : null;
}

export function hasMainstreamWatchRecord(threadUrl: string): boolean {
  return records.has(threadUrl);
}

/** 移動の取り消しなどで、このスレでは以後の監視をしないと決まっているか。 */
export function isMainstreamWatchDismissed(threadUrl: string): boolean {
  return records.get(threadUrl)?.status === "dismissed";
}

export function saveMainstreamWatch(state: MainstreamWatchState): void {
  records.set(state.currentThreadUrl, { status: "watching", state });
}

export function finishMainstreamWatch(threadUrl: string, status: "done" | "dismissed"): void {
  records.set(threadUrl, { status });
}

/** 自動更新を止めたスレの記録を消し、次にONにしたとき監視をやり直せるようにする。 */
export function releaseMainstreamWatch(threadUrl: string): void {
  if (records.get(threadUrl)?.status !== "dismissed") records.delete(threadUrl);
}

export function resetMainstreamWatchStoreForTest(): void {
  records.clear();
}
