import { History } from "lucide-react";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { createLogger } from "src/app/logger";
import { isTauriAndroidBuild, isTauriRuntime } from "src/app/platform/runtime";
import { useArchiveReplayPositionStore } from "src/features/archive-replay/browser/position-store";
import { openArchiveReplayWindow as openArchiveReplayNativeWindow } from "src/features/archive-replay/platform";
import { ReplayScrollStatusItem } from "src/features/archive-replay/ui/ReplayScrollStatusItem";
import { AutoScrollStateProvider } from "src/features/auto-refresh/browser/use-auto-scroll-state";
import { AutoRefreshStatusItem } from "src/features/auto-refresh/ui/AutoRefreshStatusItem";
import { commentOverlayController } from "src/features/comment-overlay/application";
import { getThreadPlayback } from "src/features/comment-overlay/application/thread-playback";
import { useCommentOverlay } from "src/features/comment-overlay/application/use-comment-overlay";
import { CommentOverlayStatusItem } from "src/features/comment-overlay/ui/CommentOverlayStatusItem";
import { closeOpenMediaViewer } from "src/features/media/browser/use-media-viewer-store";
import { useNextThreadSearch } from "src/features/next-thread/browser/use-next-thread-search";
import { NextThreadSearchDialog } from "src/features/next-thread/ui/NextThreadSearchDialog";
import { NgStatusProvider } from "src/features/ng/browser/use-ng-status";
import { NgStatusItem } from "src/features/ng/ui/NgStatusItem";
import { useTabBarOrientation } from "src/features/tabs/browser/use-tab-bar-orientation";
import { MobileTabBar } from "src/features/tabs/ui/MobileTabBar";
import { SharedTabBar } from "src/features/tabs/ui/SharedTabBar";
import { IkioiStatusItem } from "src/features/thread/ui/IkioiStatusItem";
import { PopularFilterStatusItem } from "src/features/thread/ui/PopularFilterStatusItem";
import { WritePanelToggleItem } from "src/features/write/ui/WritePanelToggleItem";
import { container } from "src/service-container/index";
import {
  commandPalette,
  commandPaletteStore,
} from "src/view/browser/commands/command-palette-store";
import { STATUS_BAR_PRIORITY } from "src/view/browser/components/status-bar-priority";
import {
  StatusBar,
  StatusBarItem,
  StatusBarMode,
  StatusBarProvider,
} from "src/view/browser/components/StatusBar";
import { toggleFilter } from "src/view/browser/extension/page-actions";
import { BottomPanelProvider } from "src/view/browser/hooks/use-bottom-panel";
import { PageCountStatusProvider } from "src/view/browser/hooks/use-page-count-status";
import { useViewSurface } from "src/view/browser/hooks/use-view-surface";
import { BottomPanel } from "src/view/browser/shell/BottomPanel";
import { ContentArea } from "src/view/browser/shell/ContentArea";
import { MobileHistorySwipeIndicator } from "src/view/browser/shell/MobileHistorySwipeIndicator";
import { NavigationBar } from "src/view/browser/shell/NavigationBar";
import { PageCountStatusItem } from "src/view/browser/shell/PageCountStatusItem";
import { SidePanel } from "src/view/browser/shell/SidePanel";
import { TitleBar } from "src/view/browser/shell/TitleBar";
import { useMobileHistoryGesture } from "src/view/browser/shell/use-mobile-history-gesture";
import { isAutoRefreshEnabledForPage } from "src/view/browser/state/tabs/auto-refresh-pages";
import { tabActions } from "src/view/browser/state/tabs/tab-store-actions";
import { TAB_ACTION_TYPES } from "src/view/browser/state/tabs/tab-store-types";
import {
  PaneProvider,
  useActivePaneId,
  useBottomPanelLayout,
  useTabDispatch,
  useTabStore,
  useWindowPaneDirection,
  useWindowPanes,
} from "src/view/browser/state/tabs/use-tab-store";
import { canGoBack } from "src/view/browser/types";
import {
  useFilterToolbarOpen,
  useFilterToolbarPinned,
} from "src/view/browser/utils/filter-toolbar-open-state";
import browser from "webextension-polyfill";

const logger = createLogger("view/browser");

// 利用者が選んだ次スレへも、自動スレ移動と同じように実況を引き継ぐ。
const handOffCommentOverlay = (fromThreadUrl: string, toThreadUrl: string): void =>
  commentOverlayController.reserveHandoff(fromThreadUrl, toThreadUrl);

// MCPのURL省略要求とサービスワーカー用設定を保存する。
// TabStoreはReact Context内の状態なので、UI外のサービスワーカーへはこの最小限の値だけ渡す。
const ActiveThreadBridgeState: React.FC<{ isActive: boolean }> = ({ isActive }) => {
  const { viewPage } = useTabStore();
  const activeThreadUrl = isActive && viewPage.type === "thread" ? viewPage.threadUrl : undefined;
  const format2chnet = container.config.get("format_2chnet");

  useEffect(() => {
    if (!/^(?:chrome|moz)-extension:$/.test(location.protocol) || !isActive) return;

    // 変更理由: サービスワーカーはwindowのReact状態を参照できないため、
    // URL省略要求に必要な現在スレッドだけを拡張ストレージへ同期する。
    const state = activeThreadUrl ?? null;
    void browser.runtime
      .sendMessage({
        type: "mcp-state",
        activeThreadUrl: state,
        format2chnet,
      })
      .catch((error: unknown) => {
        logger.error("現在スレッド情報の同期に失敗しました:", error);
      });
  }, [activeThreadUrl, format2chnet, isActive]);

  return null;
};

// 1ペイン分の縦カラム（タブバー＋ナビゲーション＋コンテンツ）。
// PaneProvider で囲うことで、配下の TabBar/ContentArea/各ページが自ペインのスライスを透過的に操作する。
const PaneColumn: React.FC<{ paneId: string; isActive: boolean }> = ({ paneId, isActive }) => {
  return (
    <PaneProvider paneId={paneId}>
      <PaneColumnInner isActive={isActive} />
    </PaneProvider>
  );
};

// PaneProvider 配下でしか使えない（ペインスコープの dispatch を取るため）。
const PaneColumnInner: React.FC<{ isActive: boolean }> = ({ isActive }) => {
  const dispatch = useTabDispatch();
  const { viewPage, viewTab, paneId } = useTabStore();
  const { handlers: mobileHistoryGesture, swipe: historySwipe } = useMobileHistoryGesture(
    isTauriAndroidBuild(),
    viewTab,
    dispatch,
  );
  const focusedPaneId = useActivePaneId();
  const isFocusedPane = isActive && paneId === focusedPaneId;
  const replayWindowVisible = useArchiveReplayPositionStore((state) => state.windowVisible);
  const initialBottomPanel = useBottomPanelLayout(paneId);
  const isFilterOpen = useFilterToolbarOpen(viewTab.id);
  const isFilterPinned = useFilterToolbarPinned(viewTab.id);
  const androidBackRef = useRef({ dispatch, viewTab, isFilterOpen, isFilterPinned });
  androidBackRef.current = { dispatch, viewTab, isFilterOpen, isFilterPinned };

  useEffect(() => {
    // ブラウザ上のAndroidプレビューにはネイティブの戻るボタンが存在しない。
    if (!isTauriAndroidBuild() || !isTauriRuntime()) return;
    let disposed = false;
    let unregister: (() => Promise<void>) | undefined;
    void import("@tauri-apps/api/app")
      .then(async ({ onBackButtonPress, exit }) => {
        const listener = await onBackButtonPress(() => {
          // ダイアログとポップアップには先にEscapeを渡して、画面遷移を重ねない。
          if (
            [...document.querySelectorAll('[role="dialog"], [data-popup="true"]')].some(
              (element) => element.getClientRects().length > 0,
            )
          ) {
            document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
            return;
          }
          // 画像ビューアは全画面で開くため、戻る操作ではスレの履歴を動かさずビューアだけを閉じる。
          if (closeOpenMediaViewer()) return;
          // 入力中のパレットを先に閉じ、戻る操作でタブ移動やアプリ終了が起きないようにする。
          const palette = commandPaletteStore.getState();
          if (palette.opened && palette.owner === window) {
            if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
            commandPalette.close();
            return;
          }
          if (document.querySelector('.browser-shell[data-android="true"] .bottom-panel')) {
            document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
            return;
          }
          const current = androidBackRef.current;
          if (current.isFilterOpen && !current.isFilterPinned) {
            toggleFilter(window, current.viewTab.id);
            return;
          }
          if (canGoBack(current.viewTab)) {
            current.dispatch(tabActions.goBack());
          } else {
            void exit(0).catch((error: unknown) =>
              logger.error("アプリの終了に失敗しました:", error),
            );
          }
        });
        unregister = () => listener.unregister();
        if (disposed) await unregister();
      })
      .catch((error: unknown) => logger.error("Androidの戻る操作を登録できませんでした:", error));
    return () => {
      disposed = true;
      if (unregister)
        void unregister().catch((error: unknown) =>
          logger.error("Androidの戻る操作を解除できませんでした:", error),
        );
    };
  }, []);
  const tabBarOrientation = useTabBarOrientation();
  const {
    state: nextThreadSearchState,
    searchNextThread,
    searchRelatedThreads,
    close: closeNextThreadSearch,
    selectCandidate,
  } = useNextThreadSearch({
    viewPage,
    isActive,
    // 自動更新は別ページへ移っても元のスレに結び付いたまま残るため、表示中のページで判定する。
    keepAutoRefresh: isAutoRefreshEnabledForPage(viewTab, viewPage),
    dispatch,
    onFollowThread: handOffCommentOverlay,
  });

  const [pendingThreadSearch, setPendingThreadSearch] = useState<{
    tabId: string;
    searchType: "next" | "related";
  } | null>(null);
  const { window: viewWindow } = useViewSurface();
  useEffect(() => {
    const handleSearch = (event: Event) => {
      const detail = (
        event as CustomEvent<{ tabId: string; paneId: string; searchType: "next" | "related" }>
      ).detail;
      if (detail.paneId === paneId) setPendingThreadSearch(detail);
    };
    viewWindow.addEventListener("chlens:tab-thread-search", handleSearch);
    return () => viewWindow.removeEventListener("chlens:tab-thread-search", handleSearch);
  }, [paneId, viewWindow]);
  useEffect(() => {
    if (!pendingThreadSearch || pendingThreadSearch.tabId !== viewTab.id || !isActive) return;
    setPendingThreadSearch(null);
    // タブ選択後のページで検索し、別タブの候補を開かないようにする。
    const search =
      pendingThreadSearch.searchType === "next" ? searchNextThread : searchRelatedThreads;
    void search().catch((error: unknown) =>
      logger.error("タブからのスレ検索に失敗しました", error),
    );
  }, [isActive, pendingThreadSearch, searchNextThread, searchRelatedThreads, viewTab.id]);

  // 変更理由: 水平・垂直どちらの配置でもペイン内容は同一にするため、TabBar 以外の
  // 本体部分を共通化して二重管理を防ぐ。
  const openArchiveReplayWindow = useCallback(() => {
    if (!isTauriRuntime()) {
      // コマンド一覧から除外される以外の経路でも、ブラウザ版でTauri専用窓を開かない。
      logger.error("Tauri版以外から再生窓を開こうとしました");
      return;
    }
    // 変更理由: 再生中もThreadViewとコメントOverlayを同時に使うため、
    // Mainのペインへ埋め込まず、専用Tauri窓の表示だけを要求する。
    void openArchiveReplayNativeWindow().catch((error: unknown) => {
      logger.error("再生窓の表示に失敗しました", error);
    });
  }, []);
  const navigationBar = (
    <NavigationBar
      mobileWriteAction={isTauriAndroidBuild() ? <WritePanelToggleItem mobile /> : undefined}
      openNextThreadSearchDialog={searchNextThread}
      openRelatedThreadSearchDialog={searchRelatedThreads}
      openArchiveReplayWindow={openArchiveReplayWindow}
    />
  );
  const paneBody = (
    <>
      <ActiveThreadBridgeState isActive={isFocusedPane} />
      <ContentArea isOverlayTarget={isFocusedPane} onSearchRelatedThreads={searchRelatedThreads} />
      <BottomPanel />
      {/* コマンドとナビゲーションを同じオムニバーへ集約し、
          操作元のペイン状態を使うためアクティブペインだけが起動を担当する。 */}
      {isActive ? (
        <>
          <NextThreadSearchDialog
            state={nextThreadSearchState}
            onClose={closeNextThreadSearch}
            onSelect={selectCandidate}
          />
        </>
      ) : null}
      {/* 以下はこのペインの StatusBarProvider に項目を登録する。 */}
      <NgStatusItem />
      <IkioiStatusItem />
      <PopularFilterStatusItem />
      <AutoRefreshStatusItem />
      {isFocusedPane && replayWindowVisible ? (
        <>
          <StatusBarMode id="archive-replay-mode" appearance="replay" />
          <StatusBarItem
            id="archive-replay"
            alignment="right"
            priority={STATUS_BAR_PRIORITY.right.archiveReplay}
            interactive
          >
            <button
              type="button"
              className="status-bar__btn"
              onClick={openArchiveReplayWindow}
              title="過去実況再生ウィンドウを前面に表示"
              aria-label="過去実況再生ウィンドウを前面に表示"
            >
              <History size={16} aria-hidden="true" /> <span>過去実況</span>
            </button>
          </StatusBarItem>
        </>
      ) : null}
      <ReplayScrollStatusItem />
      {!isTauriAndroidBuild() && <CommentOverlayStatusItem isActive={isFocusedPane} />}
      <PageCountStatusItem />
      {!isTauriAndroidBuild() && <WritePanelToggleItem />}
      {!isTauriAndroidBuild() && <StatusBar />}
    </>
  );

  return (
    <section
      className="pane-column"
      data-workspace-pane-id={paneId}
      data-active={isActive ? "true" : "false"}
      data-tab-orientation={tabBarOrientation}
      {...mobileHistoryGesture}
      // ペイン内のどこかを操作したらそのペインをフォーカスする。
      // capture フェーズで拾い、子要素の操作前にアクティブペインを確定させる。
      onPointerDownCapture={() => {
        if (!isActive) {
          dispatch(tabActions.setActivePane());
        }
      }}
    >
      {/*
        ステータス／NG／書き込みパネル／自動スクロールの各状態をペイン単位に分離する。
        これらのプロバイダをペイン内に降ろすことで、2ペイン時に左右それぞれが
        独立したステータスバーと書き込みパネルを持てるようにする（旧構成はシェル直下に
        1個だけ置き、アクティブペインの情報しか映せなかった）。
        StatusBar の項目登録は固定 ID なので、プロバイダがペイン単位になることで
        左右の項目衝突も自然に解消される。
      */}
      <StatusBarProvider>
        <PageCountStatusProvider>
          <NgStatusProvider>
            <BottomPanelProvider
              layout={initialBottomPanel}
              onLayoutChange={(patch) =>
                dispatch({
                  type: TAB_ACTION_TYPES.UPDATE_BOTTOM_PANEL,
                  targetPaneId: paneId,
                  patch,
                })
              }
            >
              <AutoScrollStateProvider paneId={paneId}>
                {/* 全ペイン共通の縦タブバーを窓の左端に置く。 */}
                <div className="pane-column__chrome">{navigationBar}</div>
                {paneBody}
                {historySwipe ? <MobileHistorySwipeIndicator swipe={historySwipe} /> : null}
              </AutoScrollStateProvider>
            </BottomPanelProvider>
          </NgStatusProvider>
        </PageCountStatusProvider>
      </StatusBarProvider>
    </section>
  );
};

// ペイン群を並べる行。窓の向きに応じて左右または上下に並べる。
const PaneRow: React.FC = () => {
  const { panes, activePaneId } = useWindowPanes();
  const direction = useWindowPaneDirection();

  return (
    <div className="pane-row" data-pane-direction={direction}>
      {panes.map((pane) => (
        <PaneColumn key={pane.id} paneId={pane.id} isActive={pane.id === activePaneId} />
      ))}
    </div>
  );
};

// タブバーに、コメント実況の状態をつなぐ。実況の状態が変わったときに窓全体を描き直さないよう分けている。
const WindowTabBar: React.FC = () => {
  const { snapshot } = useCommentOverlay();
  const getCommentPlayback = useCallback(
    (threadUrl: string) => {
      const { isFlowing, isPaused } = getThreadPlayback(snapshot, threadUrl);
      if (isFlowing) return "playing";
      return isPaused ? "paused" : null;
    },
    [snapshot],
  );
  return <SharedTabBar orientation="vertical" getCommentPlayback={getCommentPlayback} />;
};

// タイトルバーとワークスペースの枠。1ペインの垂直モードでは、左端のタブバーを
// タイトルバーの上端まで伸ばし、タイトルバー以下を右へ押しのける。
export const WindowShell: React.FC<{ showSidePanel?: boolean }> = ({ showSidePanel = true }) => {
  const { activePaneId } = useWindowPanes();
  const dispatch = useTabDispatch();
  const { window: viewWindow } = useViewSurface();
  useEffect(() => {
    // 窓を前面に戻したときは、その窓で最後に選んだペインを全体の操作先へ戻す。
    const onFocus = () =>
      dispatch({ type: TAB_ACTION_TYPES.SET_ACTIVE_PANE, paneId: activePaneId });
    viewWindow.addEventListener("focus", onFocus);
    return () => viewWindow.removeEventListener("focus", onFocus);
  }, [viewWindow, dispatch, activePaneId]);
  const main = (
    <>
      <TitleBar showSidePanel={showSidePanel} />
      <div className="browser-shell__workspace">
        <PaneRow />
        {showSidePanel ? <SidePanel /> : null}
      </div>
    </>
  );

  if (isTauriAndroidBuild()) {
    return (
      <div className="browser-shell__vertical-main mobile-shell">
        <PaneProvider paneId={activePaneId}>
          <MobileTabBar />
          <PaneColumnInner isActive />
        </PaneProvider>
      </div>
    );
  }

  return (
    <div className="browser-shell__vertical-frame">
      <WindowTabBar />
      <div className="browser-shell__vertical-main">{main}</div>
    </div>
  );
};
