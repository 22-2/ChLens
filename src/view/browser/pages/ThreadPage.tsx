import React, {
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  getArchiveReplayThreadCapabilities,
  useArchiveReplayPositionStore,
  useArchiveReplayResponseFilter,
} from "src/features/archive-replay/browser/position-store";
import {
  ArchiveReplayPositionLine,
  getReplayBoundaryIndex,
} from "src/features/archive-replay/ui/ArchiveReplayPositionLine";
import { readThreadAutoRefreshIntervalSec } from "src/features/auto-refresh/browser/auto-refresh-config";
import { shouldDeferExpiredAutoRefreshStop } from "src/features/auto-refresh/browser/auto-refresh-stop";
import { usePublishMainstreamCheck } from "src/features/auto-refresh/browser/mainstream-check-store";
import { usePublishThreadFetch } from "src/features/auto-refresh/browser/thread-fetch-store";
import { useThreadAutoRefresh } from "src/features/auto-refresh/browser/use-thread-auto-refresh";
import { useCommentOverlay } from "src/features/comment-overlay/application/use-comment-overlay";
import { useLiveChatReplyIndex } from "src/features/live-chat/browser/use-live-chat-reply-index";
import { useLiveChatResponses } from "src/features/live-chat/browser/use-live-chat-responses";
import { useThreadDisplayModeSetting } from "src/features/live-chat/browser/use-thread-display-mode-setting";
import { openDetachedMediaViewer } from "src/features/media/browser/use-media-viewer-store";
import { useThreadMediaViewerScope } from "src/features/media/browser/use-thread-media-viewer-scope";
import { MediaViewerContainer } from "src/features/media/ui/MediaViewerContainer";
import { useAutoNextThread } from "src/features/next-thread/browser/use-auto-next-thread";
import { useAutoNextThreadSetting } from "src/features/next-thread/browser/use-auto-next-thread-setting";
import { useRevealedNgResNums } from "src/features/ng/browser/use-revealed-ng-res-nums";
import { useThreadPopupManager } from "src/features/popup/browser/use-popup-manager";
import { PopupRenderer } from "src/features/popup/ui/PopupRenderer";
import { useTabCommandRunner } from "src/features/tabs/browser/use-tab-command-runner";
import { useTabViewRuntime } from "src/features/tabs/browser/use-tab-view-runtime";
import { useResDateDividers } from "src/features/thread/browser/use-res-date-dividers";
import { useStoredReadState } from "src/features/thread/browser/use-stored-read-state";
import { useThreadCompactLayout } from "src/features/thread/browser/use-thread-compact-layout";
import { useThreadData } from "src/features/thread/browser/use-thread-data";
import { useThreadFind } from "src/features/thread/browser/use-thread-find";
import { useThreadRefreshController } from "src/features/thread/browser/use-thread-refresh-controller";
import { useThreadSnapshotPublisher } from "src/features/thread/browser/use-thread-snapshot-publisher";
import type { VirtualKey } from "src/features/thread/browser/use-thread-virtual-list";
import {
  READ_LINE_KEY,
  REPLAY_LINE_KEY,
  useThreadVirtualList,
} from "src/features/thread/browser/use-thread-virtual-list";
import {
  useWheelPagination,
  WHEEL_THRESHOLD,
} from "src/features/thread/browser/useWheelPagination";
import { ResWithDateDivider } from "src/features/thread/ui/ResDateDivider";
import { ResItem } from "src/features/thread/ui/ResItem";
import { ThreadFindBar } from "src/features/thread/ui/ThreadFindBar";
import { ThreadMinimap } from "src/features/thread/ui/ThreadMinimap";
import { ThreadScrollFloatingActions } from "src/features/thread/ui/ThreadScrollFloatingActions";
import { VirtualResList } from "src/features/thread/ui/VirtualResList";
import { WheelScrollIndicator } from "src/features/thread/ui/WheelScrollIndicator";
import { TAB_COMMAND_IDS } from "src/view/browser/commands/tab-command-runtime";
import { PullRefreshIndicator } from "src/view/browser/components/PullRefreshIndicator";
import { useMouseGesture } from "src/view/browser/hooks/use-mouse-gesture";
import { useUrlHandlers } from "src/view/browser/hooks/use-url-handlers";
import { PendingNextThreadDialog } from "src/view/browser/pages/thread/PendingNextThreadDialog";
import { ReadPositionLine } from "src/view/browser/pages/thread/ReadPositionLine";
import { ThreadFilterBarSlot } from "src/view/browser/pages/thread/ThreadFilterBarSlot";
import { ThreadFooter } from "src/view/browser/pages/thread/ThreadFooter";
import { ThreadLoadStatus } from "src/view/browser/pages/thread/ThreadLoadStatus";
import { ThreadPageNotices } from "src/view/browser/pages/thread/ThreadPageNotices";
import { ThreadPageTopBar } from "src/view/browser/pages/thread/ThreadPageTopBar";
import { useAutoRefreshReset } from "src/view/browser/pages/thread/use-auto-refresh-reset";
import { useBlankAreaDoubleClickRefresh } from "src/view/browser/pages/thread/use-blank-area-double-click-refresh";
import { useCommentOverlayHandoff } from "src/view/browser/pages/thread/use-comment-overlay-handoff";
import { useCommentOverlaySync } from "src/view/browser/pages/thread/use-comment-overlay-sync";
import { useImageBlurConfig } from "src/view/browser/pages/thread/use-image-blur-config";
import { useOwnResFilter } from "src/view/browser/pages/thread/use-own-res-filter";
import { useOwnResTracking } from "src/view/browser/pages/thread/use-own-res-tracking";
import { useResInteractionHandlers } from "src/view/browser/pages/thread/use-res-interaction-handlers";
import { useThreadAutoRefreshActions } from "src/view/browser/pages/thread/use-thread-auto-refresh-actions";
import { useThreadAutoRefreshStop } from "src/view/browser/pages/thread/use-thread-auto-refresh-stop";
import { useThreadBlurredResNums } from "src/view/browser/pages/thread/use-thread-blurred-res-nums";
import { useThreadContextMenuHeader } from "src/view/browser/pages/thread/use-thread-context-menu-header";
import { useThreadDebugState } from "src/view/browser/pages/thread/use-thread-debug-state";
import { useThreadDisplayPause } from "src/view/browser/pages/thread/use-thread-display-pause";
import { useThreadExpiryStopHandlers } from "src/view/browser/pages/thread/use-thread-expiry-stop-handlers";
import { useThreadFilterPinned } from "src/view/browser/pages/thread/use-thread-filter-default-open-setting";
import { useThreadFilterModeToggle } from "src/view/browser/pages/thread/use-thread-filter-mode-toggle";
import { useThreadFilterReset } from "src/view/browser/pages/thread/use-thread-filter-reset";
import { useThreadImageExpansion } from "src/view/browser/pages/thread/use-thread-image-expansion";
import { useThreadMoveToBottomOnEnable } from "src/view/browser/pages/thread/use-thread-move-to-bottom-on-enable";
import {
  useThreadReadBoundary,
  useThreadReadPosition,
} from "src/view/browser/pages/thread/use-thread-read-boundary";
import { useThreadReadPositionMode } from "src/view/browser/pages/thread/use-thread-read-position-mode";
import { useThreadReadState } from "src/view/browser/pages/thread/use-thread-read-state";
import { useThreadReplyNotification } from "src/view/browser/pages/thread/use-thread-reply-notification";
import { useThreadResContextMenu } from "src/view/browser/pages/thread/use-thread-res-context-menu";
import { useThreadSmoothScroll } from "src/view/browser/pages/thread/use-thread-smooth-scroll";
import { useThreadStatusSync } from "src/view/browser/pages/thread/use-thread-status-sync";
import { useThreadTextSelection } from "src/view/browser/pages/thread/use-thread-text-selection";
import { useThreadTopBar } from "src/view/browser/pages/thread/use-thread-top-bar";
import { useThreadTopScrollOpenFilter } from "src/view/browser/pages/thread/use-thread-top-scroll-open-filter";
import {
  getAutoRefreshPageKey,
  isNextThreadWaitingForPage,
} from "src/view/browser/state/tabs/auto-refresh-pages";
import { useTabStore } from "src/view/browser/state/tabs/use-tab-store";
import { registerThreadResInteractions } from "src/view/browser/state/thread-res-interactions";
import { type Tab, type ThreadPage as ThreadPageType } from "src/view/browser/types";
import { getManualRefreshScopeKey, runManualRefresh } from "src/view/browser/utils/manual-refresh";
import { buildReplyToWrittenResSet } from "src/view/browser/utils/thread-emphasis";
interface ThreadPageProps {
  tabId: string;
  // ContentAreaから描画対象を明示して受け取り、別の表示ホストでもペインのactiveTabに依存しない。
  tab?: Tab;
  page: ThreadPageType;
  refreshKey: number;
  isActive: boolean;
  isOverlayTarget?: boolean;
  isAutoRefreshEnabled: boolean;
  startAutoRefreshAtBottom: boolean;
  onSearchRelatedThreads?: () => Promise<void>;
  scrollContainerRef?: RefObject<HTMLDivElement | null>;
}
export const ThreadPage: React.FC<ThreadPageProps> = ({
  tabId,
  tab,
  page,
  refreshKey,
  isActive,
  isOverlayTarget = isActive,
  isAutoRefreshEnabled: tabAutoRefreshEnabled,
  startAutoRefreshAtBottom,
  onSearchRelatedThreads,
  scrollContainerRef,
}) => {
  const { surface: viewSurface, dispatch, toast } = useTabViewRuntime(tabId);
  const runTabCommand = useTabCommandRunner(tabId);
  const { window: viewWindow } = viewSurface;
  const replayPosition = useArchiveReplayPositionStore((state) =>
    state.windowVisible ? state.position : null,
  );
  const threadCapabilities = getArchiveReplayThreadCapabilities(
    replayPosition,
    tabId,
    page.threadUrl,
  );
  const isArchiveReplay = threadCapabilities.isReadOnly;
  // 過去実況の専用ThreadViewは再生位置を表示する読み取り専用画面として扱い、更新を止める。
  const isAutoRefreshEnabled = tabAutoRefreshEnabled && threadCapabilities.canAutoRefresh;
  const manualRefreshScopeKey = getManualRefreshScopeKey(tabId, page);
  const rootRef = useRef<HTMLDivElement>(null);
  // refの代入だけでは再描画されないため、Portal先をstateにも同期する。
  const [popupHost, setPopupHost] = useState<HTMLDivElement | null>(null);
  const setThreadRoot = useCallback((node: HTMLDivElement | null) => {
    rootRef.current = node;
    setPopupHost((current) => (current === node ? current : node));
  }, []);
  const fallbackScrollContainerRef = useRef<HTMLDivElement>(null);
  const effectiveScrollContainerRef = scrollContainerRef ?? fallbackScrollContainerRef;
  const refreshController = useThreadRefreshController(refreshKey);
  const readSnapshot = useThreadReadBoundary(page.threadUrl);
  const replayResponseFilter = useArchiveReplayResponseFilter(replayPosition, isArchiveReplay);
  const {
    responses,
    visibleResponses,
    loading,
    isInitialLoading,
    isCacheResolved,
    error,
    expired,
    missingFromSubject,
    indexes,
    filteredResponses: derivedResponses,
    filterCounts: derivedCounts,
    filter,
    setFilter,
    searchQuery,
    setSearchQuery,
    searchOptions,
    setSearchOptions,
    searchHighlight,
    searchError,
    fetchThread,
    idPositions,
    setResponses,
    messageProtocol,
  } = useThreadData(
    tabId,
    page,
    rootRef,
    refreshController,
    readSnapshot.refreshSuccessRef,
    replayResponseFilter,
  );
  const clearFilter = useThreadFilterReset({ tabId, page, setFilter, setSearchQuery });
  const requestManualRefresh = useCallback(() => {
    if (!threadCapabilities.canRefresh) return;
    return runManualRefresh(manualRefreshScopeKey, () => runTabCommand(TAB_COMMAND_IDS.RELOAD));
  }, [manualRefreshScopeKey, runTabCommand, threadCapabilities.canRefresh]);
  const { controller: commentOverlayController, snapshot: commentOverlaySnapshot } =
    useCommentOverlay();
  const { ownResNums, handleWriteHistoryAdded, handleWriteHistoryRemoved } = useOwnResTracking({
    threadUrl: page.threadUrl,
    threadTitle: page.title,
    responses,
  });
  const { filteredResponses, filterCounts } = useOwnResFilter({
    filter,
    ownResNums,
    responses,
    derivedResponses,
    derivedCounts,
  });
  const replyToOwnResNums = useMemo(
    () => buildReplyToWrittenResSet(ownResNums, indexes.repIndex),
    [indexes.repIndex, ownResNums],
  );
  const { viewTab } = useTabStore();
  // 既存の直接利用者との互換性のため渡されたtabを残し、通常の描画経路ではそれを優先する。
  const navigationTab = tab ?? viewTab;
  const { mode: threadDisplayMode } = useThreadDisplayModeSetting();
  const isLiveChat = threadDisplayMode === "live-chat";
  const compactLayout = useThreadCompactLayout();
  const isFilterEnabled = filter !== "all" || searchQuery.trim() !== "";
  const isCommentOverlayTarget =
    commentOverlaySnapshot.state.status === "running" &&
    commentOverlaySnapshot.state.targetThreadUrl === page.threadUrl;
  const isCommentOverlayVisible =
    commentOverlaySnapshot.state.status === "running" && commentOverlaySnapshot.visible;
  const isCommentOverlayFlowing = isCommentOverlayTarget && commentOverlaySnapshot.visible;
  const isNextThreadWaiting = tab ? isNextThreadWaitingForPage(tab, page) : false;
  useCommentOverlaySync({
    controller: commentOverlayController,
    threadUrl: page.threadUrl,
    responses,
    // 非表示でもOverlay対象の新着snapshotは共有し、未開始スレはフォーカス中だけ保持する。
    isActive: isOverlayTarget || isCommentOverlayTarget,
    isAutoRefreshEnabled,
    isNextThreadWaiting,
    ownResponseNumbers: ownResNums,
  });
  useCommentOverlayHandoff({
    page,
    responses,
    loading,
    isOverlayTarget,
    isAutoRefreshEnabled,
    isCommentOverlayVisible,
    commentOverlaySnapshot,
    navigationTab,
    commentOverlayController,
    ownResNums,
  });
  // loading中もwheel更新の共有cooldownを維持し、RELOADでsubject.txtの再確認を揃える。
  const wheelPagination = useWheelPagination({
    isEnabled: isActive && threadCapabilities.canRefresh,
    isLoading: loading,
    cooldownScopeKey: manualRefreshScopeKey,
    containerRef: effectiveScrollContainerRef,
    edge: "bottom",
    onRefresh: requestManualRefresh,
  });
  const { mediaViewerScopeId, openMediaFromUrl } = useThreadMediaViewerScope(tabId, page.threadUrl);
  const {
    enabled: isAutoNextThreadEnabled,
    mode: autoNextThreadMode,
    searchDurationSeconds: nextThreadSearchDurationSeconds,
  } = useAutoNextThreadSetting();
  const autoNextThreadResponseMessages = useMemo(
    () => responses.map((response) => response.message),
    [responses],
  );
  const isFilterPinned = useThreadFilterPinned();
  const { expandedImages, imageWidths, resizeImage, toggleImage } = useThreadImageExpansion(
    page.threadUrl,
  );
  const [miniAaResNums, setMiniAaResNums] = useState<Set<number>>(new Set());
  const { revealedNgResNums, handleNgRevealedChange } = useRevealedNgResNums();
  const {
    activeTopBar,
    filterBarPlacement,
    closeTopBar,
    closeTopBarPreservingFilter,
    openFilterToolbar,
    searchFocusKey,
    suppressInitialFocus,
  } = useThreadTopBar({
    tabId,
    isActive,
    searchQuery,
    setSearchQuery,
    clearFilter,
    hasActiveFilter: filter !== "all",
    pinnedOpen: isFilterPinned,
  });
  useThreadFilterModeToggle({
    tabId,
    isActive,
    setFilter,
    openFilterToolbar,
  });
  useMouseGesture(rootRef, viewSurface);
  const {
    popups,
    anchorPreviews,
    treePopupItems,
    idPopupItems,
    contextMenuItems,
    hasAnchorPreviews,
    addTreePopup,
    addPopupContextMenu,
    addIdPopup,
    clearAnchorPreviewHideTimer,
    closeNonContextPopups,
    closePopupById,
    closePopupChildren,
    isPopupDescendantOf,
    toggleTreePopupPinned,
    toggleIdPopupPinned,
    toggleAnchorPopupPinned,
    hasPopupChild,
    hideAnchorPreview,
    hideAnchorPreviewImmediately,
    showAnchorPreview,
  } = useThreadPopupManager({
    scopeId: tabId,
    rootRef,
    resMap: indexes.resMap,
  });
  useThreadTopScrollOpenFilter({
    activeTopBar,
    closeTopBar: closeTopBarPreservingFilter,
    filterBarPlacement,
    isActive,
    openFilterToolbar,
    rootRef,
  });
  useThreadSmoothScroll({
    containerRef: effectiveScrollContainerRef,
    rootRef,
    isActive,
  });
  // 非アクティブタブの強調は消すが、Overlay対象の実況と次スレ探索は続ける。
  const isActiveAutoRefreshEnabled = (isActive || isCommentOverlayFlowing) && isAutoRefreshEnabled;
  // 次スレ待機中も、追従位置の計測と次スレ探索の経路（トラッキング）は止めない。
  const isActiveAutoRefreshTracking =
    (isActive || isCommentOverlayFlowing) && (isAutoRefreshEnabled || isNextThreadWaiting);
  const isReplayFollowing = isActive && isArchiveReplay && replayPosition?.followMode === "live";
  const autoRefreshPageKey = getAutoRefreshPageKey(page);
  useAutoRefreshReset(dispatch, autoRefreshPageKey, tabAutoRefreshEnabled, threadCapabilities);
  const {
    responseLimit,
    isAutoRefreshStopped,
    autoRefreshExpired,
    hasReachedThreadLimit,
    shouldStopFetching,
    shouldDeferNextThreadStop,
    stopMessage,
    isNextThreadFeatureEnabled,
  } = useThreadAutoRefreshStop({
    tab,
    page,
    isAutoNextThreadEnabled,
    canAutoAdvance: threadCapabilities.canAutoAdvance,
    responseCount: responses.length,
    expired,
    missingFromSubject,
  });
  const isTextSelecting = useThreadTextSelection(rootRef);
  const isThreadDisplayPaused = useThreadDisplayPause({
    tabId,
    threadUrl: page.threadUrl,
    isActive,
    isAutoRefreshEnabled,
    popupCount: popups.length,
    isTextSelecting,
  });
  // 自動追従の結果は自動更新と再生の循環依存を避けて描画後に同期する。
  const [liveChatFollowing, setLiveChatFollowing] = useState(false);
  const moveToBottomOnEnable = useThreadMoveToBottomOnEnable({
    isActive,
    isAutoRefreshEnabled,
    liveChatFollowing,
  });
  const liveChat = useLiveChatResponses({
    responses: filteredResponses,
    scopeKey: `${tabId}\u0000${page.threadUrl}`,
    // 次スレ探索中は自動更新がONのままでも、dat落ち後の残りは待たずに表示する。
    // 検索・絞り込み中も保留せず、結果から新着が欠落するのを防ぐ。
    enabled: isLiveChat && !isFilterEnabled && !autoRefreshExpired,
    isActive,
    isAutoRefreshEnabled,
    isFetching: loading,
    intervalMs: readThreadAutoRefreshIntervalSec(page.threadUrl) * 1000,
    isFollowing: liveChatFollowing,
    paused: isThreadDisplayPaused,
  });
  const displayedResponses = liveChat.responses;
  const liveChatReplies = useLiveChatReplyIndex({
    scopeKey: `${tabId}\u0000${page.threadUrl}`,
    isFlowing: liveChat.isFlowing,
    baseline: liveChat.baseline,
    responses,
    releasedResponses: liveChat.responses,
    repIndex: indexes.repIndex,
  });
  const {
    handleAutoRefreshStop,
    handleEnableAutoRefresh,
    handleNextThreadSearchExhausted,
    handleFollowNextThread,
  } = useThreadAutoRefreshActions({
    page,
    autoRefreshPageKey,
    canAutoRefresh: threadCapabilities.canAutoRefresh,
    isAutoRefreshEnabled,
    isNextThreadWaiting,
    dispatch,
    toast,
    commentOverlayController,
  });
  const handleNewResponses = useThreadReplyNotification({
    page,
    responses,
    ownResNums,
    replyToOwnResNums,
    displayedResNums: liveChatReplies.replySourceNums,
  });
  const { onThreadExpired, onThreadExpiredDetected } = useThreadExpiryStopHandlers({
    tabId,
    tab,
    autoRefreshPageKey,
    expired,
    missingFromSubject,
    responseCount: responses.length,
    isAutoRefreshEnabled,
    isCommentOverlayFlowing,
    stopMessage,
    canEnterNextThreadWait: isNextThreadFeatureEnabled && shouldDeferNextThreadStop,
    handleAutoRefreshStop,
    dispatch,
  });
  const { autoScrollBoundaryRef, canAutoScroll, isAutoScrolling } = useThreadAutoRefresh({
    enabled: isActiveAutoRefreshTracking,
    followWithoutRefresh: isReplayFollowing,
    startAtBottom: !isReplayFollowing && startAutoRefreshAtBottom,
    moveToBottomOnEnable,
    threadUrl: page.threadUrl,
    refreshController,
    // 待機中は取得を止めたままにする。dat落ちの表示が一時的に外れても、タイマーを再開させないため。
    expired: shouldStopFetching || isNextThreadWaiting,
    loading,
    pauseAutoScroll: isThreadDisplayPaused,
    pauseRefresh: isThreadDisplayPaused,
    responseCount: responses.length,
    lastResponseNum: responses.at(-1)?.num ?? null,
    rootRef,
    requestRefresh: () => runTabCommand(TAB_COMMAND_IDS.RELOAD),
    onNewResponses: handleNewResponses,
    // 新着が一定回数(=間隔×N)来なかったら、放置スレと判断して自動更新を止める。
    onAutoStop: isCommentOverlayFlowing
      ? undefined
      : () => handleAutoRefreshStop("新着が止まったため自動更新を停止しました"),
    // dat落ち・満了後は候補が板一覧へ現れるまで探索を続け、自動更新の停止を保留する。
    deferAutoStop: shouldDeferNextThreadStop,
    onThreadExpired,
    onThreadExpiredDetected,
    deferExpiredStop: shouldDeferExpiredAutoRefreshStop({
      shouldDeferNextThreadStop,
      expired: autoRefreshExpired,
      hasReachedThreadLimit,
      isActive,
      isDraining: liveChat.isDraining,
    }),
  });
  useLayoutEffect(() => {
    // 循環する二つのフックの間で、レイアウト測定結果を次の描画へ渡す。
    // oxlint-disable-next-line react/set-state-in-effect
    setLiveChatFollowing(canAutoScroll);
  }, [canAutoScroll]);
  const {
    status: autoNextThreadStatus,
    pendingMove: pendingAutoNextThreadMove,
    cancelPendingMove,
    selectPendingCandidate,
  } = useAutoNextThread({
    autoRefreshEnabled: isActiveAutoRefreshTracking,
    featureEnabled: isNextThreadFeatureEnabled,
    threadUrl: page.threadUrl,
    threadTitle: page.title,
    responseCount: responses.length,
    responseLimit,
    expired: autoRefreshExpired,
    mode: autoNextThreadMode,
    searchDurationSeconds: nextThreadSearchDurationSeconds,
    responseMessages: autoNextThreadResponseMessages,
    toast,
    // 変更理由: Overlay実況中は本文タブが非表示でも次スレ探索を継続し、
    // 次スレへ移った後に実況対象を途切れず引き継げるようにする。
    // 表示待ちの末尾レスを次スレ移動で捨てない。非表示時のOverlay実況は従来どおり続ける。
    canAutoScroll:
      (!isActive || !liveChat.isDraining) && (isCommentOverlayFlowing || canAutoScroll),
    // コメント流し中は画面を確認・操作できないため、次スレ候補の表示待ちを省略する。
    skipMoveDelay: isCommentOverlayFlowing,
    followThread: handleFollowNextThread,
    watchOpenedThread: isAutoRefreshEnabled,
    onSearchExhausted: handleNextThreadSearchExhausted,
  });
  // スレ画面の監視と、コメント実況の分裂スレ取得のどちらが確認していても同じ表示にする。
  const isWatchingMainstream =
    autoNextThreadStatus === "watching" && (isCommentOverlayFlowing || canAutoScroll);
  usePublishMainstreamCheck(
    tabId,
    page.threadUrl,
    isWatchingMainstream || (isCommentOverlayTarget && commentOverlaySnapshot.isCheckingMainstream),
  );
  usePublishThreadFetch(tabId, page.threadUrl, loading);
  // 外部CLIから停止判定の入力値をまとめて確認できるよう、描画ごとの最新値を公開する。
  useThreadDebugState(tabId, {
    tabId,
    threadUrl: page.threadUrl,
    isActive,
    loading,
    responseCount: responses.length,
    responseLimit,
    expired,
    missingFromSubject,
    isAutoRefreshEnabled,
    isActiveAutoRefreshEnabled,
    isNextThreadWaiting,
    isAutoRefreshStopped,
    autoRefreshExpired,
    hasReachedThreadLimit,
    shouldStopFetching,
    shouldDeferNextThreadStop,
    canAutoScroll,
    isAutoScrolling,
    isLiveChat,
    isThreadDisplayPaused,
    liveChatPendingCount: liveChat.pendingCount,
    liveChatIsDraining: liveChat.isDraining,
    isCommentOverlayTarget,
    isCommentOverlayFlowing,
    hasPendingAutoNextThreadMove: pendingAutoNextThreadMove != null,
  });
  const imageBlurConfig = useImageBlurConfig();
  const readPositionMode = useThreadReadPositionMode();
  const storedReadState = useStoredReadState(page.threadUrl);
  // 変更理由: 取得済みの既読状態をeffect経由でコピーすると、区切り線の表示が1描画遅れる。
  const manualReadNum = storedReadState?.read ?? null;
  const replayBoundary =
    isArchiveReplay && replayPosition && replayPosition.followMode !== "live"
      ? getReplayBoundaryIndex(
          displayedResponses,
          replayPosition.playbackAt,
          replayPosition.responseNumber,
        )
      : -1;
  const { readBoundary, minimapReadPosition } = useThreadReadPosition(
    displayedResponses,
    readPositionMode === "manual" ? manualReadNum : readSnapshot.read,
    readPositionMode,
    isArchiveReplay || isFilterEnabled,
    readSnapshot.isVisible,
  );
  // 描画負荷を抑えるため表示範囲のレスだけを描画し、位置計算もここへまとめる。
  const virtualList = useThreadVirtualList({
    responses: displayedResponses,
    replayBoundary,
    readBoundary,
    scrollContainerRef: effectiveScrollContainerRef,
    // 自動更新で追従している間は、新着の実測で高さが変わっても最下部に留める。
    stickToEnd:
      (isActiveAutoRefreshTracking || isReplayFollowing) &&
      !isFilterEnabled &&
      canAutoScroll &&
      !isThreadDisplayPaused,
    debugKey: `virtual-list:${tabId}`,
    isActive,
    compact: compactLayout,
  });

  const { measureReadState: measureVirtualReadState, highlightResponse: highlightVirtualResponse } =
    virtualList;
  const getTopVisibleResNum = useCallback(
    () => measureVirtualReadState(1)?.last ?? null,
    [measureVirtualReadState],
  );
  const find = useThreadFind({
    isActive,
    responses: displayedResponses,
    scrollToResponse: virtualList.scrollToResponse,
    getTopVisibleResNum,
    rootRef,
  });

  const { scrollToResponse, isInitialReadStateResolved, markReadThrough } = useThreadReadState({
    tabId,
    threadUrl: page.threadUrl,
    isActive,
    responses,
    loading: loading || (page.initialResNum != null && isFilterEnabled),
    rootRef,
    initialResNum: page.initialResNum,
    dispatch,
    scrollToResponse: virtualList.scrollToResponse,
    measureReadState: virtualList.measureReadState,
    readPositionMode,
    isFiltering: isFilterEnabled,
    onInitialRead: readSnapshot.setBoundary,
    refreshSuccessRef: readSnapshot.refreshSuccessRef,
  });
  const handleMinimapResponseClick = useCallback(
    (resNum: number, options: { scroll: boolean; align?: "start" | "center" }) => {
      if (!options.scroll) {
        // 変更理由: スクロール領域のクリックはポインタダウンで移動済みのため、
        // 離したときに先頭合わせで再スクロールせず、強調だけを行う。
        highlightVirtualResponse(resNum);
        return;
      }
      // 変更理由: ミニマップはポップアップを閉じる間も更新し続けるCSS animationで位置がずれるため、
      // 対象レスへ直接ジャンプしてハイライトを確実に開始する。
      scrollToResponse(resNum, { highlight: true, align: options.align });
    },
    [highlightVirtualResponse, scrollToResponse],
  );

  const { handleUrlClick, handleUrlContextMenu, openPopupUrlContextMenu } = useUrlHandlers({
    threadUrl: page.threadUrl,
    dispatch,
    openMediaFromUrl,
    addPopupContextMenu,
  });
  const {
    openAnchorPreviewFromPopup,
    handleIdClick,
    handlePopupIdClick,
    handleRepClick,
    handleReplyPreviewClick,
    closePopup,
    handleRepClickInPopup,
    handleOpenRootReplyTree,
    openRootReplyTreeAt,
    openRepliesAt,
    handleOpenRootReplyTreeInPopup,
    resolveReplyTreeRoot,
    handleAnchorClick,
  } = useResInteractionHandlers({
    indexes,
    addTreePopup,
    addIdPopup,
    showAnchorPreview,
    hideAnchorPreview,
    hideAnchorPreviewImmediately,
    clearAnchorPreviewHideTimer,
    closeNonContextPopups,
    scrollToResponse,
  });

  useEffect(
    () =>
      registerThreadResInteractions(tabId, page.threadUrl, {
        showAnchor: (targets, rect, label) => showAnchorPreview(targets, rect, label, 0),
        hideAnchor: () => hideAnchorPreview(0),
        openReplies: openRepliesAt,
        openRootReplyTree: openRootReplyTreeAt,
      }),
    [
      tabId,
      page.threadUrl,
      showAnchorPreview,
      hideAnchorPreview,
      openRepliesAt,
      openRootReplyTreeAt,
    ],
  );

  const { ngResNums } = useThreadStatusSync({
    tabId,
    threadUrl: page.threadUrl,
    loading,
    responses,
    displayedResponses,
    ownResNums,
    replyToOwnResNums,
  });

  const blurredResNums = useThreadBlurredResNums({
    responses,
    indexes,
    imageBlurConfig,
  });
  // 画像一覧も本文と同じぼかし判定にするため、判定結果を含めて公開する。
  useThreadSnapshotPublisher({
    tabId,
    enabled: !isArchiveReplay,
    threadUrl: page.threadUrl,
    responses,
    visibleResponses,
    replyIndex: liveChatReplies.repIndex,
    messageProtocol,
    blurredResNums,
    imageBlurRadius: imageBlurConfig.radius,
    loading: isInitialLoading,
    error,
    expired,
  });

  const { openPopupResContextMenu, openThreadResContextMenu } = useThreadResContextMenu({
    addPopupContextMenu,
    closePopup,
    fetchThread,
    filter,
    filteredResponses,
    handleAnchorClick,
    hideAnchorPreviewImmediately,
    blurredResNums,
    messageProtocol,
    miniAaResNums,
    ownResNums,
    page,
    tab: navigationTab,
    tabId,
    onWriteHistoryAdded: handleWriteHistoryAdded,
    onWriteHistoryRemoved: handleWriteHistoryRemoved,
    searchQuery,
    setFilter,
    setSearchQuery,
    setMiniAaResNums,
    setResponses,
    markReadThrough:
      !isArchiveReplay && readPositionMode === "manual" && isInitialReadStateResolved
        ? markReadThrough
        : undefined,
  });

  const contextMenuHeader = useThreadContextMenuHeader({
    navigationTab,
    page,
    canRefresh: threadCapabilities.canRefresh,
    requestManualRefresh,
    runTabCommand,
    closePopupById,
  });

  const handleDoubleClick = useBlankAreaDoubleClickRefresh({
    canRefresh: threadCapabilities.canRefresh,
    viewWindow,
    requestManualRefresh,
  });

  const replayLine =
    replayBoundary >= 0 ? (
      <ArchiveReplayPositionLine
        key="archive-replay-position"
        playbackAt={replayPosition?.playbackAt}
        boundary={replayBoundary}
        active={isActive && !loading && isInitialReadStateResolved}
      />
    ) : null;
  const readLine = readBoundary >= 0 ? <ReadPositionLine mode={readPositionMode} /> : null;

  const dateDividers = useResDateDividers(displayedResponses, compactLayout);
  const displayedResponseByNum = useMemo(
    () => new Map(displayedResponses.map((res) => [res.num, res])),
    [displayedResponses],
  );
  const renderVirtualItem = (key: VirtualKey) => {
    if (key === REPLAY_LINE_KEY) return replayLine;
    if (key === READ_LINE_KEY) return readLine;
    const res = typeof key === "number" ? displayedResponseByNum.get(key) : undefined;
    if (!res) return null;
    const idCount = res.id ? (indexes.idIndex.get(res.id)?.size ?? 0) : 0;
    const idPos = res.id ? (idPositions.get(res.num) ?? 0) : 0;
    const repCount = liveChatReplies.repIndex.get(res.num)?.size ?? 0;
    const item = (
      <ResItem
        // 新着だけに入場動作を付け、切り替え時の既存レスを一斉に動かさない。
        // 変更理由: 範囲外へ外れて描画し直したレスで入場動作を繰り返さないよう、表示済みのレスは除く。
        animateEntry={
          liveChat.isFlowing &&
          res.num > liveChat.baseline &&
          !(liveChatReplies.replySourceNums?.has(res.num) ?? false)
        }
        onEntryDisplayed={liveChatReplies.onEntryDisplayed}
        res={res}
        expandedImageUrls={expandedImages?.get(res.num)}
        inlineImageWidths={
          imageWidths.threadUrl === page.threadUrl ? imageWidths.responses.get(res.num) : undefined
        }
        onResizeImage={(url, width) => resizeImage(res.num, url, width)}
        onToggleImage={(url) => toggleImage(res.num, url)}
        onOpenDetachedImage={(url, images, saveImages) =>
          openDetachedMediaViewer(url, images, mediaViewerScopeId, saveImages)
        }
        idPos={idPos}
        idCount={idCount}
        repCount={repCount}
        miniAa={res.isAA === true || miniAaResNums.has(res.num)}
        compact={compactLayout}
        messageProtocol={messageProtocol}
        searchHighlight={searchHighlight}
        onIdClick={handleIdClick}
        onRepClick={handleRepClick}
        onOpenRootReplyTree={handleOpenRootReplyTree}
        onUrlClick={handleUrlClick}
        onUrlContextMenu={handleUrlContextMenu}
        onAnchorClick={handleAnchorClick}
        onAnchorHover={showAnchorPreview}
        onAnchorLeave={hideAnchorPreview}
        onContextMenu={openThreadResContextMenu}
        onReplyPreviewClick={handleReplyPreviewClick}
        isOwn={ownResNums.has(res.num)}
        isReplyToOwn={replyToOwnResNums.has(res.num)}
        isImageBlurred={blurredResNums.has(res.num)}
        imageBlurRadius={imageBlurConfig.radius}
        ngResNums={ngResNums}
        resMap={indexes.resMap}
        threadUrl={page.threadUrl}
        ngRevealed={revealedNgResNums.has(res.num)}
        onNgRevealedChange={handleNgRevealedChange}
        findQuery={find.highlightQuery}
        findOptions={find.options}
        findActiveField={find.activeMatch?.resNum === res.num ? find.activeMatch.field : undefined}
        findActiveOccurrence={
          find.activeMatch?.resNum === res.num ? find.activeMatch.occurrence : undefined
        }
      />
    );
    return <ResWithDateDivider date={dateDividers?.get(res.num)}>{item}</ResWithDateDivider>;
  };

  // 本文がまだ無い初回読み込み中と、本文がなく取得に失敗したときは、本文の代わりに状態を示す。
  const showLoadStatus = isInitialLoading || (isCacheResolved && !!error && responses.length === 0);

  // ジェスチャーuseEffectでrootRefが確実にマウント済みになるよう、loading中の早期returnを廃止し常にrootRef付きdivを描画する
  return (
    <div ref={setThreadRoot} className="thread-page" onDoubleClick={handleDoubleClick}>
      <PullRefreshIndicator
        edge="bottom"
        containerRef={effectiveScrollContainerRef}
        enabled={isActive && threadCapabilities.canRefresh}
        loading={loading}
        error={error}
        scopeKey={manualRefreshScopeKey}
        onRefresh={requestManualRefresh}
      />
      {pendingAutoNextThreadMove ? (
        <PendingNextThreadDialog
          move={pendingAutoNextThreadMove}
          onClose={cancelPendingMove}
          onSelect={selectPendingCandidate}
        />
      ) : null}
      <WheelScrollIndicator
        {...wheelPagination}
        threshold={WHEEL_THRESHOLD}
        portalContainerRef={effectiveScrollContainerRef}
      />
      {/* 変更理由: 読み込み中や取得失敗の表示でも、フィルタバーの表示は activeTopBar に従う。
          描画を省くと、保存済みのフィルタを復元したタブや常時表示の設定でも、フィルタが有効なのに
          バーが無く、解除する手段も見えなくなる。分岐の外に置くので、読み込み後も作り直されない。 */}
      <div className="thread-page__sticky-header" data-toast-avoid="">
        {!showLoadStatus && find.isOpen ? <ThreadFindBar find={find} /> : null}
        <ThreadFilterBarSlot placement={filterBarPlacement}>
          <ThreadPageTopBar
            activeTopBar={activeTopBar}
            filter={filter}
            filterCounts={filterCounts}
            onClose={closeTopBar}
            onFilterChange={setFilter}
            onSearchQueryChange={setSearchQuery}
            searchFocusKey={searchFocusKey}
            suppressInitialFocus={suppressInitialFocus}
            searchQuery={searchQuery}
            searchOptions={searchOptions}
            onSearchOptionsChange={setSearchOptions}
            searchError={searchError}
          />
        </ThreadFilterBarSlot>

        {/* 取得失敗は読み込み表示がエラーと再試行を示すため、通知欄での二重表示を避ける。 */}
        {!showLoadStatus ? (
          <ThreadPageNotices
            expired={!isArchiveReplay && expired}
            missingFromSubject={!isArchiveReplay && missingFromSubject}
            error={error}
            isNextThreadWaiting={isNextThreadWaiting}
            onCancelNextThreadWaiting={() =>
              handleAutoRefreshStop("次スレ待機をキャンセルしました")
            }
            onSearchRelatedThreads={onSearchRelatedThreads}
          />
        ) : null}
      </div>
      {showLoadStatus ? (
        <ThreadLoadStatus
          loading={isInitialLoading}
          error={error}
          onRetry={() => runManualRefresh(manualRefreshScopeKey, () => void fetchThread(true))}
        />
      ) : (
        <>
          <div className="thread-page__responses">
            {/* 変更理由: 非表示のタブでもレスのDOMを持ち続けるとタブ数に比例してメモリが増えるため、
                表示中だけ一覧を描画する。見ていた位置と実測値は useThreadVirtualList の仮想izerが保持する。 */}
            {isActive ? (
              <VirtualResList
                virtualizer={virtualList.virtualizer}
                keys={virtualList.keys}
                renderItem={renderVirtualItem}
                highlightKey={virtualList.highlightKey}
                onHighlightApplied={virtualList.onHighlightApplied}
              />
            ) : null}
          </div>

          <ThreadFooter
            hasResponses={displayedResponses.length > 0}
            filtered={isFilterEnabled}
            tracking={isActiveAutoRefreshTracking || isReplayFollowing}
            canAutoScroll={canAutoScroll}
            isAutoScrolling={isAutoScrolling}
            boundaryRef={autoScrollBoundaryRef}
          />
          <PopupRenderer
            host={popupHost}
            anchorPreviews={anchorPreviews}
            idPopupItems={idPopupItems}
            treePopupItems={treePopupItems}
            contextMenuItems={contextMenuItems}
            contextMenuHeader={contextMenuHeader}
            messageProtocol={messageProtocol}
            repIndex={liveChatReplies.repIndex}
            replySourceNums={liveChatReplies.replySourceNums}
            idIndex={indexes.idIndex}
            resMap={indexes.resMap}
            hasAnchorPreviews={hasAnchorPreviews}
            hasPopupChild={hasPopupChild}
            isPopupDescendantOf={isPopupDescendantOf}
            onAnchorClick={handleAnchorClick}
            onAnchorHover={showAnchorPreview}
            onPopupAnchorHover={openAnchorPreviewFromPopup}
            onAnchorLeave={hideAnchorPreview}
            onClearAnchorPreviewHideTimer={clearAnchorPreviewHideTimer}
            onClosePopupById={closePopupById}
            onClosePopupChildren={closePopupChildren}
            onToggleTreePopupPinned={toggleTreePopupPinned}
            onToggleIdPopupPinned={toggleIdPopupPinned}
            onToggleAnchorPopupPinned={toggleAnchorPopupPinned}
            onIdLinkClick={handleIdClick}
            onPopupIdLinkClick={handlePopupIdClick}
            onRepClickInPopup={handleRepClickInPopup}
            onOpenRootReplyTreeInPopup={handleOpenRootReplyTreeInPopup}
            resolveReplyTreeRoot={resolveReplyTreeRoot}
            onResContextMenuOpen={openPopupResContextMenu}
            onUrlClick={handleUrlClick}
            onUrlContextMenuOpen={openPopupUrlContextMenu}
            threadTitle={page.title}
            threadUrl={page.threadUrl}
            blurredResNums={blurredResNums}
            ngResNums={ngResNums}
            ownResNums={ownResNums}
            replyToOwnResNums={replyToOwnResNums}
          />
          <ThreadMinimap
            rootRef={rootRef}
            layout={virtualList.layout}
            repIndex={liveChatReplies.repIndex}
            responseCount={displayedResponses.length}
            replayBoundary={replayBoundary >= 0 ? replayBoundary : undefined}
            readPosition={minimapReadPosition}
            activeTopBar={activeTopBar}
            onResponseClick={handleMinimapResponseClick}
            debugKey={`thread-minimap:${tabId}`}
          />
          <ThreadScrollFloatingActions
            rootRef={rootRef}
            isActive={isActive}
            isAutoRefreshEnabled={isAutoRefreshEnabled}
            isNextThreadWaiting={isNextThreadWaiting}
            tabId={tabId}
            threadUrl={page.threadUrl}
            canAutoRefresh={threadCapabilities.canAutoRefresh}
            isFilterEnabled={isFilterEnabled}
            loading={loading}
            expired={autoRefreshExpired}
            responseCount={responses.length}
            onEnableAutoRefresh={handleEnableAutoRefresh}
          />
          <MediaViewerContainer scopeId={mediaViewerScopeId} />
        </>
      )}
    </div>
  );
};
