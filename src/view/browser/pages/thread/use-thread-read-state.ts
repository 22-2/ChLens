import type { RefObject } from "react";
import { type Dispatch, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createLogger } from "src/app/logger";
import type { ThreadScrollToResponseOptions } from "src/features/thread/browser/use-thread-virtual-list";
import { container } from "src/service-container/index";
import type { IReadState, IRes } from "src/service-container/interfaces";
import { useLatestRef } from "src/view/browser/hooks/use-latest-ref";
import { useViewSurface } from "src/view/browser/hooks/use-view-surface";
import type { ThreadReadPositionMode } from "src/view/browser/pages/thread/use-thread-read-position-mode";
import { tabActions } from "src/view/browser/state/tabs/tab-store-actions";
import type { ScopedTabAction } from "src/view/browser/state/tabs/tab-store-types";
import {
  consumePendingThreadResJump,
  findThreadScrollContainer,
  peekPendingThreadResJump,
  type PendingThreadJump,
  subscribeThreadResJump,
} from "src/view/browser/utils/thread-read-state";

const logger = createLogger("view/browser");

interface UseThreadReadStateParams {
  tabId: string;
  threadUrl: string;
  isActive: boolean;
  responses: IRes[];
  loading: boolean;
  initialResNum?: number;
  dispatch: Dispatch<ScopedTabAction>;
  rootRef: RefObject<HTMLDivElement | null>;
  /**
   * 指定レスへスクロールする。並びにないレスなら false。
   * 変更理由: レス一覧を仮想化して範囲外のレスがDOMにないため、DOMを探さず
   * レス一覧の位置計算から移動・計測する関数を呼び出し側から受け取る。
   */
  scrollToResponse: (resNum: number, options?: ThreadScrollToResponseOptions) => boolean;
  /** 表示中の位置から既読状態を計測する。表示前なら null。 */
  measureReadState: (
    received: number,
  ) => Pick<IReadState, "last" | "read" | "received" | "offset"> | null;
  readPositionMode?: ThreadReadPositionMode;
  isFiltering?: boolean;
  onInitialRead?: (read: number | null) => void;
  refreshSuccessRef?: RefObject<(() => void) | null>;
}

interface UseThreadReadStateResult {
  isInitialReadStateResolved: boolean;
  scrollToResponse: (resNum: number, options?: ThreadScrollToResponseOptions) => boolean;
  markReadThrough: (resNum: number) => Promise<void>;
}

export function useThreadReadState({
  tabId,
  threadUrl,
  isActive,
  responses,
  loading,
  initialResNum,
  dispatch,
  rootRef,
  scrollToResponse,
  measureReadState,
  readPositionMode = "auto",
  isFiltering = false,
  onInitialRead,
  refreshSuccessRef,
}: UseThreadReadStateParams): UseThreadReadStateResult {
  const { window: viewWindow } = useViewSurface();
  const [initialReadState, setInitialReadState] = useState<IReadState | null>(null);
  const [hasLoadedInitialReadState, setHasLoadedInitialReadState] = useState(false);
  const [isInitialReadStateResolved, setIsInitialReadStateResolved] = useState(false);
  const [pendingThreadJump, setPendingThreadJump] = useState<PendingThreadJump | null>(null);
  const latestReadStateRef = useRef<IReadState | null>(null);
  const saveReadStateTimerRef = useRef<number | null>(null);
  const isFilteringRef = useLatestRef(isFiltering);

  // 変更理由: URLのレス指定は開いたときの1回だけ効かせ、以後の復元は保存位置に任せる。
  // 初期位置を決めた箇所から呼び、まだ表示していないタブの指定は残す。
  const resolveInitialReadState = useCallback(() => {
    setIsInitialReadStateResolved(true);
    if (initialResNum != null) {
      dispatch(tabActions.consumeInitialResNum(tabId, threadUrl, initialResNum));
    }
  }, [dispatch, initialResNum, tabId, threadUrl]);

  const saveCurrentReadState = useCallback(async () => {
    // 絞り込みで見えないレスを、表示しただけで既読に進めない。
    if (
      readPositionMode !== "auto" ||
      !isActive ||
      !isInitialReadStateResolved ||
      isFilteringRef.current
    )
      return;

    const measuredReadState = measureReadState(responses.length);
    if (!measuredReadState) return;

    const previousReadState = latestReadStateRef.current;
    const nextReadState: IReadState = {
      url: threadUrl,
      last: measuredReadState.last,
      read: Math.max(previousReadState?.read ?? 0, measuredReadState.read),
      received: Math.max(previousReadState?.received ?? 0, measuredReadState.received),
      offset: measuredReadState.offset,
      date: Date.now(),
    };

    if (
      previousReadState &&
      previousReadState.last === nextReadState.last &&
      previousReadState.read === nextReadState.read &&
      previousReadState.received === nextReadState.received &&
      (previousReadState.offset ?? null) === (nextReadState.offset ?? null)
    ) {
      return;
    }

    latestReadStateRef.current = nextReadState;
    try {
      await container.readState.set(nextReadState);
    } catch (error) {
      logger.error(error);
    }
  }, [
    isActive,
    isInitialReadStateResolved,
    readPositionMode,
    threadUrl,
    responses.length,
    measureReadState,
    isFilteringRef,
  ]);

  useLayoutEffect(() => {
    if (!refreshSuccessRef) return;
    const capture = () => {
      if (readPositionMode !== "auto" || !isInitialReadStateResolved) return;
      // 最新の描画はまだ古い本文なので、更新前に見えていた既読を確定できる。
      const measured =
        isActive && !isFilteringRef.current ? measureReadState(responses.length) : null;
      const read = Math.max(latestReadStateRef.current?.read ?? 0, measured?.read ?? 0);
      onInitialRead?.(read > 0 ? read : null);
      if (measured) void saveCurrentReadState();
    };
    refreshSuccessRef.current = capture;
    return () => {
      if (refreshSuccessRef.current === capture) refreshSuccessRef.current = null;
    };
  }, [
    refreshSuccessRef,
    readPositionMode,
    isInitialReadStateResolved,
    isActive,
    isFilteringRef,
    measureReadState,
    responses.length,
    onInitialRead,
    saveCurrentReadState,
  ]);

  const markReadThrough = useCallback(
    async (resNum: number) => {
      if (!Number.isFinite(resNum) || resNum <= 0) return;
      // 既存の既読保存先を使い、手動位置もブックマークや板一覧の既読数と同期する。
      const nextReadState: IReadState = {
        url: threadUrl,
        last: Math.trunc(resNum),
        read: Math.trunc(resNum),
        received: Math.max(latestReadStateRef.current?.received ?? 0, responses.length),
        offset: null,
        date: Date.now(),
      };
      latestReadStateRef.current = nextReadState;
      setInitialReadState(nextReadState);
      try {
        await container.readState.set(nextReadState);
      } catch (error) {
        logger.error("手動の既読位置の保存に失敗しました", { threadUrl, resNum, error });
        throw error;
      }
    },
    [responses.length, threadUrl],
  );

  const scheduleReadStateSave = useCallback(() => {
    if (saveReadStateTimerRef.current != null) {
      viewWindow.clearTimeout(saveReadStateTimerRef.current);
    }
    saveReadStateTimerRef.current = viewWindow.setTimeout(() => {
      saveReadStateTimerRef.current = null;
      void saveCurrentReadState();
    });
  }, [saveCurrentReadState, viewWindow]);

  useEffect(() => {
    let cancelled = false;

    setInitialReadState(null);
    setHasLoadedInitialReadState(false);
    setIsInitialReadStateResolved(false);
    setPendingThreadJump(peekPendingThreadResJump(threadUrl));
    latestReadStateRef.current = null;

    const loadInitialThreadReadState = async () => {
      let nextReadState = container.bookmark.get(threadUrl)?.readState ?? null;

      try {
        const storedReadState = await container.readState.get(threadUrl);
        if (
          storedReadState &&
          (!nextReadState || container.util.isNewerReadState(nextReadState, storedReadState))
        ) {
          nextReadState = storedReadState;
        }
      } catch (error) {
        logger.error(error);
      }

      if (cancelled) return;

      latestReadStateRef.current = nextReadState;
      onInitialRead?.(nextReadState?.read ?? null);
      setInitialReadState(nextReadState);
      setHasLoadedInitialReadState(true);
    };

    void loadInitialThreadReadState();

    return () => {
      cancelled = true;
    };
  }, [threadUrl, onInitialRead]);

  useEffect(() => {
    return subscribeThreadResJump((jump) => {
      if (jump.threadUrl !== threadUrl) return;
      setPendingThreadJump(jump);
    });
  }, [threadUrl]);

  useEffect(() => {
    // 変更理由: 同じスレを複数ペインで開いた場合も、Overlayが選んだタブだけが
    // レスジャンプ要求を消費するようにする。
    if (
      !isActive ||
      !pendingThreadJump ||
      (pendingThreadJump.targetTabId && pendingThreadJump.targetTabId !== tabId) ||
      responses.length === 0 ||
      loading
    )
      return;

    const performJump = () => {
      if (!scrollToResponse(pendingThreadJump.resNum)) return false;
      consumePendingThreadResJump(threadUrl, pendingThreadJump.token);
      setPendingThreadJump((current) =>
        current?.token === pendingThreadJump.token ? null : current,
      );
      resolveInitialReadState();
      viewWindow.requestAnimationFrame(() => {
        void saveCurrentReadState();
      });
      return true;
    };
    // 変更理由: 絞り込み解除やスレ再読込の直前に要求が来た場合、まだ並びにない
    // レスへはスクロールできない。並びが変わると scrollToResponse が作り直されて
    // この effect が再実行されるため、そこで再試行して要求を消費する。
    performJump();
  }, [
    isActive,
    tabId,
    loading,
    threadUrl,
    pendingThreadJump,
    resolveInitialReadState,
    responses.length,
    saveCurrentReadState,
    scrollToResponse,
    viewWindow,
  ]);

  useLayoutEffect(() => {
    if (
      !isActive ||
      isInitialReadStateResolved ||
      pendingThreadJump ||
      !hasLoadedInitialReadState ||
      responses.length === 0 ||
      loading
    ) {
      return;
    }

    // URLの指定は保存済み位置より優先し、存在しない場合は保存位置へ戻す。
    const jumpedToUrl = initialResNum != null && scrollToResponse(initialResNum);
    if (!jumpedToUrl && initialReadState?.last) {
      scrollToResponse(initialReadState.last, {
        highlight: false,
        // 保存値のnullはoffset未設定を表すため、スクロールAPIにはundefinedで渡す。
        offset: initialReadState.offset ?? undefined,
      });
    }

    resolveInitialReadState();
    viewWindow.requestAnimationFrame(() => {
      void saveCurrentReadState();
    });
  }, [
    hasLoadedInitialReadState,
    initialReadState,
    initialResNum,
    isActive,
    isInitialReadStateResolved,
    loading,
    pendingThreadJump,
    resolveInitialReadState,
    responses.length,
    saveCurrentReadState,
    scrollToResponse,
    viewWindow,
  ]);

  useEffect(() => {
    if (
      readPositionMode !== "auto" ||
      !isActive ||
      !isInitialReadStateResolved ||
      responses.length === 0
    )
      return;

    const scrollContainer = findThreadScrollContainer(rootRef.current);
    if (!scrollContainer) return;

    const handleScroll = () => {
      scheduleReadStateSave();
    };

    scrollContainer.addEventListener("scroll", handleScroll, { passive: true });

    return () => {
      scrollContainer.removeEventListener("scroll", handleScroll);
      if (saveReadStateTimerRef.current != null) {
        viewWindow.clearTimeout(saveReadStateTimerRef.current);
        saveReadStateTimerRef.current = null;
      }
      void saveCurrentReadState();
    };
  }, [
    isActive,
    readPositionMode,
    isInitialReadStateResolved,
    responses.length,
    rootRef,
    saveCurrentReadState,
    scheduleReadStateSave,
    viewWindow,
  ]);

  useEffect(() => {
    if (
      readPositionMode !== "auto" ||
      !isActive ||
      !isInitialReadStateResolved ||
      loading ||
      responses.length === 0
    ) {
      return;
    }

    // 変更理由: 自動更新で received だけ増えたケースはスクロールイベントが発生しないため、
    // レス数変化時にも保存を予約して未読数の取りこぼしを防ぐ。
    scheduleReadStateSave();
  }, [
    isActive,
    isInitialReadStateResolved,
    loading,
    readPositionMode,
    isFiltering,
    responses.length,
    scheduleReadStateSave,
  ]);

  useEffect(() => {
    const handlePageHide = () => {
      if (saveReadStateTimerRef.current != null) {
        viewWindow.clearTimeout(saveReadStateTimerRef.current);
        saveReadStateTimerRef.current = null;
      }
      void saveCurrentReadState();
    };
    viewWindow.addEventListener("pagehide", handlePageHide);
    return () => {
      viewWindow.removeEventListener("pagehide", handlePageHide);
    };
  }, [saveCurrentReadState, viewWindow]);

  return { isInitialReadStateResolved, scrollToResponse, markReadThrough };
}
