import type { MutableRefObject } from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { recordDebugEvent } from "src/app/debug/debug-log";
import { createLogger } from "src/app/logger";
import {
  getThreadListCache,
  setThreadListCache,
} from "src/features/thread-list/ui/thread-list-shared";
import { saveThreadListSnapshot } from "src/features/thread-list/ui/thread-list-snapshots";
import { container } from "src/service-container/index";
import type { IThread } from "src/service-container/interfaces";
import { consumeManualRefresh } from "src/view/browser/utils/manual-refresh";

const logger = createLogger("view/browser");
// 同じタブの履歴へ戻ったときだけ直前の一覧を使い、初めて開く板は従来どおり取得する。
const sessionLists = new Map<
  string,
  { threads: IThread[]; at: number; board: typeof container.board }
>();

interface UseThreadListDataOptions {
  boardUrl: string;
  refreshKey: number;
  manualRefreshScopeKey: string;
  autoRefreshRequestRef: MutableRefObject<{ boardUrl: string; refreshKey: number } | null>;
  onSnapshotSaved: () => void;
  /** 板を開いた時刻。取得完了の時刻で閲覧日時を進めないために参照する。 */
  visitedBoardRef: MutableRefObject<{ url: string; lastVisited: number } | null>;
  /** 取得確認後の保存へ引き継ぐ、解決済みの板名。 */
  resolvedBoardTitlesRef: MutableRefObject<Map<string, string>>;
}

/**
 * スレ一覧の取得・キャッシュ復元・NG設定変更への追従を担う。
 *
 * 変更理由: 取得フロー(成功・注意メッセージ付きの空結果・失敗時のキャッシュ復元)は
 * 画面の表示状態と独立して検証できるため、ThreadListPage から切り出す。
 */
export function useThreadListData({
  boardUrl,
  refreshKey,
  manualRefreshScopeKey,
  autoRefreshRequestRef,
  onSnapshotSaved,
  visitedBoardRef,
  resolvedBoardTitlesRef,
}: UseThreadListDataOptions) {
  const cachedList = sessionLists.get(manualRefreshScopeKey);
  const initialList = useRef(cachedList?.board === container.board ? cachedList : undefined);
  const restoreOnMount = useRef(initialList.current !== undefined);
  const previousRefreshKeyRef = useRef(refreshKey);
  const requestIdRef = useRef(0);
  const initialFetchFinishedRef = useRef(initialList.current !== undefined);
  const [threads, setThreads] = useState<IThread[]>(() => initialList.current?.threads ?? []);
  const [loading, setLoading] = useState(initialList.current === undefined);
  const [showRefreshOverlay, setShowRefreshOverlay] = useState(false);
  const [isAutoRefreshing, setIsAutoRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // ステータスバーに出す最終読み込み時刻。キャッシュ表示は実際の読み込みではないため含めない。
  // 板を添えて持ち、板が変わった直後に前の板の時刻を出さないようにする。
  const [loadedState, setLoadedState] = useState<{ boardUrl: string; at: number } | null>(() =>
    initialList.current ? { boardUrl, at: initialList.current.at } : null,
  );

  const fetchThreads = useCallback(async () => {
    const requestId = ++requestIdRef.current;
    const startedAt = Date.now();
    const isRefresh = previousRefreshKeyRef.current !== refreshKey;
    const wasManual = isRefresh && consumeManualRefresh(manualRefreshScopeKey);
    const autoRequest = autoRefreshRequestRef.current;
    // 手動更新が同時に入った場合は手動の表示を優先し、別の板への遷移には引き継がない。
    const isAutoRefresh =
      isRefresh &&
      !wasManual &&
      autoRequest?.boardUrl === boardUrl &&
      autoRequest.refreshKey === previousRefreshKeyRef.current;
    autoRefreshRequestRef.current = null;
    previousRefreshKeyRef.current = refreshKey;
    if (isRefresh) {
      // 「押していないのに更新された」という報告を後から追えるよう、再取得の起点を残す。
      const source = wasManual ? "manual" : isAutoRefresh ? "auto" : "other";
      recordDebugEvent("thread-list", "スレ一覧を再取得します", { boardUrl, source });
    }
    setLoading(true);
    setIsAutoRefreshing(isAutoRefresh);
    setShowRefreshOverlay(isRefresh && !isAutoRefresh);
    setError(null);
    try {
      // container経由でBoardサービスにアクセス
      const result = await container.board.getThreads(boardUrl);
      if (requestId !== requestIdRef.current) return;
      initialFetchFinishedRef.current = true;
      setThreads(result.threads);
      if (!result.message && result.threads.length > 0) {
        // 実際にスレ一覧を取得・解析できた板だけを確認し、ホストの固定リストを不要にする。
        // 名前が先に届く場合も拾い、取得完了の時刻で閲覧日時を進めない。
        const visitedAt =
          visitedBoardRef.current?.url === boardUrl
            ? visitedBoardRef.current.lastVisited
            : startedAt;
        container.openedBoards.upsertOpenedBoardEntry(
          boardUrl,
          resolvedBoardTitlesRef.current.get(boardUrl) ?? null,
          visitedAt,
          true,
        );
      }
      if (result.threads.length > 0 || !result.message) {
        // 変更理由: 注意メッセージ付きの空結果で直前の正常キャッシュを上書きすると、
        // 戻る操作時に復元できず誤警告だけが残るため、失敗相当の空結果は保存しない。
        void setThreadListCache(boardUrl, result.threads);
        // 取得できた一覧だけを履歴に残し、警告付きの空結果は保存しない。
        void saveThreadListSnapshot(boardUrl, result.threads).then(onSnapshotSaved);
        const at = Date.now();
        sessionLists.delete(manualRefreshScopeKey);
        sessionLists.set(manualRefreshScopeKey, {
          threads: result.threads,
          at,
          board: container.board,
        });
        if (sessionLists.size > 100) sessionLists.delete(sessionLists.keys().next().value!);
        setLoadedState({ boardUrl, at });
      }
      // 戻る操作直後は「取得成功 + 注意メッセージ」が返る場合があるため、
      // 一覧を描画できる件数がある間はエラー文言を出さずUIの連続性を優先する。
      if (result.message && result.threads.length === 0) {
        const cached = await getThreadListCache(boardUrl);
        if (requestId !== requestIdRef.current) return;
        if (cached && cached.length > 0) {
          // 変更理由: 初回起動後に履歴からスレ一覧へ戻る際、サービスの注意メッセージと
          // IDBキャッシュ復元が競合しても、表示可能な一覧があるなら誤警告を出さない。
          setThreads(cached);
        } else {
          setError(result.message);
        }
      }
    } catch (e) {
      if (requestId !== requestIdRef.current) return;
      logger.error("スレッド一覧の取得に失敗しました:", {
        boardUrl: boardUrl,
        error: e,
      });
      const cached = await getThreadListCache(boardUrl);
      if (requestId !== requestIdRef.current) return;
      initialFetchFinishedRef.current = true;
      if (cached && cached.length > 0) {
        // 変更理由: 一時的な通信失敗でもキャッシュから一覧を復元できる場合は、画面上部を
        // エラーで塞がず、利用可能な直前データを優先する。詳細な失敗はログに残す。
        setThreads(cached);
      } else {
        setError(e instanceof Error ? e.message : "スレッド一覧の取得に失敗しました");
      }
    } finally {
      // 変更理由: finally で return すると catch から投げた例外まで握りつぶすため、
      // 後始末は最新の取得だけに限り、return は使わない。
      if (requestId === requestIdRef.current) {
        initialFetchFinishedRef.current = true;
        setLoading(false);
        setIsAutoRefreshing(false);
        // 変更理由: 完了後のフェード用にスピナーを残すとロード時間より長く見えるため、
        // 成功・失敗のどちらでも取得完了と同時に更新表示を終了する。
        setShowRefreshOverlay(false);
      }
    }
    // refreshKeyが変わったとき（更新ボタン押下）に再取得を走らせる
  }, [
    autoRefreshRequestRef,
    manualRefreshScopeKey,
    onSnapshotSaved,
    boardUrl,
    refreshKey,
    visitedBoardRef,
    resolvedBoardTitlesRef,
  ]);

  // 変更理由: 通信が先に完了した場合、遅れて届くキャッシュで最新結果を上書きしない。
  useEffect(() => {
    let cancelled = false;
    initialFetchFinishedRef.current = restoreOnMount.current;
    void (async () => {
      const cached = await getThreadListCache(boardUrl);
      if (!cancelled && !initialFetchFinishedRef.current && cached && cached.length > 0) {
        setThreads(cached);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [boardUrl]);

  useEffect(() => {
    if (restoreOnMount.current) {
      restoreOnMount.current = false;
      let cancelled = false;
      const requestId = requestIdRef.current;
      // 一覧を閉じている間の既読変更は通知を受け取れないため、ローカルDBから復元する。
      void container.readState
        .getByBoard(boardUrl)
        .then((states) => {
          if (cancelled || requestId !== requestIdRef.current) return;
          const byUrl = new Map(states.map((state) => [state.url, state]));
          setThreads((current) =>
            current.map((thread) => ({ ...thread, readState: byUrl.get(thread.url) })),
          );
        })
        .catch((error: unknown) => logger.error("スレ一覧の既読情報を復元できませんでした", error));
      return () => {
        cancelled = true;
      };
    }
    void fetchThreads();
    return () => {
      requestIdRef.current += 1;
    };
  }, [boardUrl, fetchThreads]);

  useEffect(() => {
    // NG設定が更新されたら、一覧のスレッドに対しても判定を再実行する。
    const handleNgChanged = () => {
      setThreads((prev) =>
        prev.map((thread) => {
          const ngResult = container.ng.isNGBoard(thread.title, boardUrl, thread.resCount);
          // 変更理由: hideは一覧から除外し、collapseだけを折りたたみ領域へ送る。
          const highlight =
            ngResult?.action === "highlight" ||
            ngResult?.type === "HighlightTitle" ||
            ngResult?.type === "RegExpHighlightTitle";
          const demoted = ngResult?.action === "collapse";

          return {
            ...thread,
            ng: highlight || demoted ? null : ngResult,
            demoted: demoted ? ngResult : null,
            highlight: highlight ? ngResult : null,
          };
        }),
      );
    };

    container.message.on("ng_changed", handleNgChanged);
    return () => {
      container.message.off("ng_changed", handleNgChanged);
    };
  }, [boardUrl]);

  // 板が変わった直後は前の板の時刻を出さず、新しい取得が成功するまで未読み込みとして扱う。
  const lastLoadedAt = loadedState?.boardUrl === boardUrl ? loadedState.at : null;

  return {
    threads,
    setThreads,
    loading,
    isAutoRefreshing,
    showRefreshOverlay,
    error,
    fetchThreads,
    lastLoadedAt,
  };
}
