import { CirclePause, CirclePlay, Clock3, Hourglass, Pause, RefreshCw } from "lucide-react";
import React, { useState } from "react";
import { IDLE_STOP_TIMEOUT_OPTIONS } from "src/features/auto-refresh/browser/auto-refresh-config";
import { useMainstreamCheckStore } from "src/features/auto-refresh/browser/mainstream-check-store";
import {
  manualPauseKey,
  useManualPauseStore,
} from "src/features/auto-refresh/browser/manual-pause-store";
import type { ThreadFetchProgress } from "src/features/auto-refresh/browser/thread-fetch-progress";
import {
  MAX_BOARD_INTERVAL_SEC,
  MAX_INTERVAL_SEC,
  MIN_BOARD_INTERVAL_SEC,
  MIN_INTERVAL_SEC,
  useAutoRefreshPanel,
} from "src/features/auto-refresh/browser/use-auto-refresh-panel";
import { useAutoScrollState } from "src/features/auto-refresh/browser/use-auto-scroll-state";
import { usePopupAutoScrollPauseSetting } from "src/features/auto-refresh/browser/use-popup-auto-scroll-pause-setting";
import { useThreadFetchProgress } from "src/features/auto-refresh/browser/use-thread-fetch-progress";
import {
  type ThreadDisplayMode,
  useThreadDisplayModeSetting,
} from "src/features/live-chat/browser/use-thread-display-mode-setting";
import { useAutoNextThreadSetting } from "src/features/next-thread/browser/use-auto-next-thread-setting";
import type { AutoNextThreadMode } from "src/features/next-thread/domain/next-thread-search";
import { MiniWindow } from "src/view/browser/components/MiniWindow";
import {
  MiniWindowDetails,
  MiniWindowField,
  MiniWindowNote,
  MiniWindowSection,
  MiniWindowSelect,
  type MiniWindowSelectOption,
  MiniWindowSeparator,
  MiniWindowSlider,
  MiniWindowToggle,
} from "src/view/browser/components/MiniWindowControls";
import { STATUS_BAR_PRIORITY } from "src/view/browser/components/status-bar-priority";
import { StatusBarItem, StatusBarMode } from "src/view/browser/components/StatusBar";
import { useMiniWindowTrigger } from "src/view/browser/hooks/use-mini-window-trigger";
import { useTabStore } from "src/view/browser/state/tabs/use-tab-store";

// -----------------------------------------------------------------------
// ミニウィンドウの中身（UI のみ、ロジックは props 経由）
// -----------------------------------------------------------------------
interface ThreadAutoRefreshPanelContentProps {
  /** 2ペインで同時にパネルを開いても、ラベルが別タブの選択欄へ結び付かないようにする。 */
  idPrefix: string;
  displayMode: ThreadDisplayMode;
  onDisplayModeChange: (mode: ThreadDisplayMode) => void;
  isEnabled: boolean;
  isOnThread: boolean;
  isAutoNextThreadEnabled: boolean;
  autoNextThreadMode: AutoNextThreadMode;
  intervalSec: number;
  idleStopTimeoutValue: string;
  pauseAutoScrollOnPopup: boolean;
  isDetailsOpen: boolean;
  onDetailsOpenChange: (open: boolean) => void;
  onAutoNextThreadToggle: () => void;
  onAutoNextThreadModeChange: (mode: AutoNextThreadMode) => void;
  onPauseAutoScrollOnPopupToggle: () => void;
  onToggle: () => void;
  onIntervalChange: (sec: number) => void;
  onIdleStopTimeoutChange: (value: string) => void;
}

const THREAD_DISPLAY_MODE_OPTIONS: readonly MiniWindowSelectOption<ThreadDisplayMode>[] = [
  { value: "normal", label: "通常" },
  { value: "live-chat", label: "ライブチャット風" },
];

const AUTO_NEXT_THREAD_MODE_OPTIONS: readonly MiniWindowSelectOption<AutoNextThreadMode>[] = [
  { value: "balanced", label: "標準" },
  { value: "aggressive", label: "積極" },
];

// 変更理由: 選択肢名に説明を含めるとセレクトが横に広がり、注記にすると縦に長くなるため、
// 判定モードの違いはホバーで読めるツールチップに置く。
const AUTO_NEXT_THREAD_MODE_DESCRIPTION =
  "標準: 精度と追従性のバランスを取ります / 積極: スレタイの変化を広く許容します";

// 秒ごとに変わる値を入れると、読み上げ名とバーの登録内容が毎秒変わるため、秒数は含めない。
const FETCH_TITLES: Partial<Record<ThreadFetchProgress["phase"], string>> = {
  slow: "読み込み中",
  stalled: "掲示板の応答待ち",
  rateLimited: "アクセス制限が明けるのを待っています",
};

const THREAD_ONLY_REASON = "スレッドを開いているときに有効です";

/**
 * よく触る「ON/OFF・間隔・表示形式」を上に置き、一度決めたら触らない設定は
 * 折りたたみへ入れて、開いた直後のミニウィンドウの高さを抑える。
 */
const ThreadAutoRefreshPanelContent: React.FC<ThreadAutoRefreshPanelContentProps> = ({
  idPrefix,
  displayMode,
  onDisplayModeChange,
  isEnabled,
  isOnThread,
  isAutoNextThreadEnabled,
  autoNextThreadMode,
  intervalSec,
  idleStopTimeoutValue,
  pauseAutoScrollOnPopup,
  isDetailsOpen,
  onDetailsOpenChange,
  onAutoNextThreadToggle,
  onAutoNextThreadModeChange,
  onPauseAutoScrollOnPopupToggle,
  onToggle,
  onIntervalChange,
  onIdleStopTimeoutChange,
}) => (
  <>
    <MiniWindowSection>
      <MiniWindowToggle
        label="自動更新"
        checked={isEnabled}
        onToggle={onToggle}
        disabled={!isOnThread}
        disabledReason={THREAD_ONLY_REASON}
      />
      {!isOnThread && <MiniWindowNote>{THREAD_ONLY_REASON}</MiniWindowNote>}
      <MiniWindowSlider
        label="更新間隔"
        min={MIN_INTERVAL_SEC}
        max={MAX_INTERVAL_SEC}
        step={5}
        value={intervalSec}
        valueLabel={`${intervalSec}秒`}
        onChange={onIntervalChange}
      />
      {/* 表示形式と取得周期を一つのパネルで扱い、ライブ専用の通信設定を増やさない。 */}
      <MiniWindowField label="表示形式" htmlFor={`${idPrefix}-display-mode`}>
        <MiniWindowSelect
          id={`${idPrefix}-display-mode`}
          value={displayMode}
          options={THREAD_DISPLAY_MODE_OPTIONS}
          onChange={onDisplayModeChange}
        />
      </MiniWindowField>
    </MiniWindowSection>

    <MiniWindowDetails summary="詳細設定" open={isDetailsOpen} onOpenChange={onDetailsOpenChange}>
      <MiniWindowSection>
        <MiniWindowToggle
          label="自動次スレ移動"
          checked={isAutoNextThreadEnabled}
          onToggle={onAutoNextThreadToggle}
          disabled={!isOnThread}
          disabledReason={THREAD_ONLY_REASON}
        />
        <MiniWindowField label="次スレ判定" htmlFor={`${idPrefix}-next-thread-mode`}>
          <MiniWindowSelect
            id={`${idPrefix}-next-thread-mode`}
            value={autoNextThreadMode}
            options={AUTO_NEXT_THREAD_MODE_OPTIONS}
            title={AUTO_NEXT_THREAD_MODE_DESCRIPTION}
            onChange={onAutoNextThreadModeChange}
            disabled={!isOnThread}
          />
        </MiniWindowField>
        <MiniWindowNote>レス上限到達後に次スレを探し、見つからなければ停止します</MiniWindowNote>
      </MiniWindowSection>

      <MiniWindowSeparator />

      <MiniWindowSection>
        <MiniWindowField label="新着なしで停止" htmlFor={`${idPrefix}-idle-stop`}>
          <MiniWindowSelect
            id={`${idPrefix}-idle-stop`}
            value={idleStopTimeoutValue}
            options={IDLE_STOP_TIMEOUT_OPTIONS}
            onChange={onIdleStopTimeoutChange}
          />
        </MiniWindowField>
        <MiniWindowToggle
          label="ポップアップ表示中は一時停止"
          checked={pauseAutoScrollOnPopup}
          onToggle={onPauseAutoScrollOnPopupToggle}
        />
      </MiniWindowSection>
    </MiniWindowDetails>
  </>
);

interface ThreadListAutoRefreshPanelContentProps {
  isEnabled: boolean;
  intervalSec: number;
  onToggle: () => void;
  onIntervalChange: (sec: number) => void;
}

const ThreadListAutoRefreshPanelContent: React.FC<ThreadListAutoRefreshPanelContentProps> = ({
  isEnabled,
  intervalSec,
  onToggle,
  onIntervalChange,
}) => (
  <>
    <MiniWindowSection>
      <MiniWindowToggle label="自動更新" checked={isEnabled} onToggle={onToggle} />
      <MiniWindowNote>スレ一覧を開いている間だけ、同じタブで自動更新します</MiniWindowNote>
      <MiniWindowSlider
        label="更新間隔"
        min={MIN_BOARD_INTERVAL_SEC}
        max={MAX_BOARD_INTERVAL_SEC}
        step={10}
        value={intervalSec}
        valueLabel={`${intervalSec}秒`}
        onChange={onIntervalChange}
      />
    </MiniWindowSection>
  </>
);

/**
 * 通信中だけ回る更新アイコン。
 * 変更理由: 以前は追従中ずっと回していたため、応答を待たされていても動いて見えた。
 * 通信は一瞬で終わることが多いので、途中で止めて飛ばず、1回転し終えてから止める。
 */
const FetchSpinner: React.FC<{ isFetching: boolean }> = ({ isFetching }) => {
  const [isTurning, setIsTurning] = useState(isFetching);
  if (isFetching && !isTurning) setIsTurning(true);
  return (
    <RefreshCw
      size={13}
      className={`auto-refresh-pause__spinner${isTurning ? " icon--spinning" : ""}`}
      onAnimationIteration={() => {
        if (!isFetching) setIsTurning(false);
      }}
      aria-hidden="true"
    />
  );
};

// -----------------------------------------------------------------------
// ステータスバーアイテム本体
// -----------------------------------------------------------------------
export const AutoRefreshStatusItem: React.FC = () => {
  const { viewTab, viewPage } = useTabStore();
  const pauseKey = viewPage.type === "thread" ? manualPauseKey(viewTab.id, viewPage.threadUrl) : "";
  const manuallyPaused = useManualPauseStore((state) => !!state.paused[pauseKey]);
  const isMainstreamChecking = useMainstreamCheckStore((state) => !!state.checking[pauseKey]);
  const setManuallyPaused = useManualPauseStore((state) => state.setPaused);
  const { mode: displayMode, setMode: setDisplayMode } = useThreadDisplayModeSetting();
  const {
    panelKind,
    isOnThread,
    isEnabled,
    isNextThreadWaiting,
    intervalSec,
    idleStopTimeoutValue,
    toggle,
    setIntervalSec,
    setIdleStopTimeout,
  } = useAutoRefreshPanel();
  const {
    enabled: isAutoNextThreadEnabled,
    mode: autoNextThreadMode,
    setEnabled: setAutoNextThreadEnabled,
    setMode: setAutoNextThreadMode,
  } = useAutoNextThreadSetting();
  const { enabled: pauseAutoScrollOnPopup, setEnabled: setPauseAutoScrollOnPopup } =
    usePopupAutoScrollPauseSetting();
  const { canAutoScroll, isAutoScrolling, isPaused } = useAutoScrollState();
  // ミニウィンドウを閉じ直しても、詳細設定を開いたまま使い続けられるよう本体側で保持する。
  const [isDetailsOpen, setIsDetailsOpen] = useState(false);

  // 早期returnする前にすべてのhooksを呼び出す必要があるため、panelKindが変わったら
  // フック側で閉じ、表示可否はJSXレベルで分岐する。
  const {
    triggerRef: miniWindowTriggerRef,
    anchor: miniWindowAnchor,
    toggle: toggleMiniWindow,
    close: closeMiniWindow,
  } = useMiniWindowTrigger(panelKind);

  // 変更理由: 全体の status-bar accent は StatusBarMode が source of truth なので、
  // スレ/スレ一覧の両方で同じ active 判定をここに集約する。
  // ポップアップ中も自動更新のON状態は維持し、一時停止だけをアイコンで示す。
  const isStatusActive =
    panelKind === "thread"
      ? isEnabled && (canAutoScroll || isAutoScrolling)
      : panelKind === "threadList"
        ? isEnabled
        : false;
  // 変更理由: 次スレ待機は自動更新のONではないため、ONの表示より優先して待機として見せる。
  const isStatusWaiting = panelKind === "thread" && isNextThreadWaiting;
  const isCheckingMainstream =
    panelKind === "thread" && isEnabled && !isPaused && isMainstreamChecking;
  const fetchProgress = useThreadFetchProgress({
    fetchKey: pauseKey,
    threadUrl: viewPage.type === "thread" ? viewPage.threadUrl : "",
    enabled: panelKind === "thread" && isEnabled && !isPaused,
  });
  const statusAppearance = isStatusWaiting ? "waiting" : isStatusActive ? "active" : null;
  const canPauseFromIcon =
    panelKind === "thread" && isEnabled && (manuallyPaused || (isStatusActive && !isPaused));
  // 次スレ待機はOFFとは別の状態で、探索中に誤って開始操作へ切り替えない。
  const canStartFromIcon = panelKind != null && !isEnabled && !isNextThreadWaiting;
  const intervalLabel = `${intervalSec} s`;

  // panelKindがnullの場合はこのコンポーネント全体を表示しない
  if (panelKind == null) {
    return null;
  }

  const itemTitle = isStatusWaiting
    ? "スレッド自動更新: 次スレ待機中（次スレを探しています）"
    : panelKind === "thread"
      ? !isEnabled
        ? "スレッド自動更新: OFF"
        : isPaused
          ? `スレッド自動更新: 一時停止中（${manuallyPaused ? "手動" : "ポップアップ表示中"}, ${intervalSec}秒間隔）`
          : FETCH_TITLES[fetchProgress.phase] != null
            ? `スレッド自動更新: ${FETCH_TITLES[fetchProgress.phase]}（${intervalSec}秒間隔）`
            : isCheckingMainstream
              ? `スレッド自動更新: 本流を確認中（同じ番組で勢いのあるスレを探しています, ${intervalSec}秒間隔）`
              : canAutoScroll || isAutoScrolling
                ? `スレッド自動更新: 追従中（${intervalSec}秒間隔）`
                : `スレッド自動更新: 待機中（末尾から離れています, ${intervalSec}秒間隔）`
      : !isEnabled
        ? "スレ一覧自動更新: OFF"
        : `スレ一覧自動更新: ON（${intervalSec}秒間隔）`;

  const renderStatusIcon = () => {
    if (isStatusWaiting) {
      return <Hourglass size={13} aria-hidden="true" />;
    }
    if (panelKind === "thread") {
      if (!isEnabled) {
        return <RefreshCw size={13} aria-hidden="true" />;
      }
      if (isPaused) {
        return <Pause size={13} aria-hidden="true" />;
      }
      if (canAutoScroll || isAutoScrolling) {
        return <RefreshCw size={13} className="icon--spinning" aria-hidden="true" />;
      }
      return <Clock3 size={13} aria-hidden="true" />;
    }

    if (isEnabled) {
      return <RefreshCw size={13} className="icon--spinning" aria-hidden="true" />;
    }

    return <Pause size={13} aria-hidden="true" />;
  };

  const windowTitle = panelKind === "thread" ? "スレッド自動更新" : "スレ一覧自動更新";
  const followLabel = isStatusWaiting
    ? "次スレ待機中"
    : panelKind === "thread" && isEnabled
      ? isPaused
        ? "一時停止中"
        : fetchProgress.label != null
          ? fetchProgress.label
          : isCheckingMainstream
            ? "本流を確認中"
            : canAutoScroll || isAutoScrolling
              ? "追従中"
              : "待機中"
      : null;

  return (
    <>
      <StatusBarMode id="auto-refresh-status-mode" appearance={statusAppearance} />

      <StatusBarItem
        id="auto-refresh-status"
        alignment="right"
        priority={STATUS_BAR_PRIORITY.right.autoRefresh}
        title={itemTitle}
        interactive
      >
        <div className="auto-refresh-controls">
          {canStartFromIcon && (
            <button
              type="button"
              className="status-bar__btn"
              onClick={toggle}
              title="自動更新を開始"
              aria-label="自動更新を開始"
            >
              <CirclePlay size={13} aria-hidden="true" />
            </button>
          )}
          {canPauseFromIcon && (
            <button
              type="button"
              className="status-bar__btn auto-refresh-pause"
              onClick={() => setManuallyPaused(pauseKey, !manuallyPaused)}
              title={manuallyPaused ? "自動更新を再開" : "自動更新を一時停止"}
              aria-label={manuallyPaused ? "自動更新を再開" : "自動更新を一時停止"}
            >
              {!manuallyPaused && (
                <FetchSpinner
                  isFetching={
                    fetchProgress.phase !== "idle" && fetchProgress.phase !== "rateLimited"
                  }
                />
              )}
              {/* 一時停止中は押すと再開するので、停止の記号ではなく再生の記号を出す。 */}
              {manuallyPaused ? (
                <CirclePlay size={13} aria-hidden="true" />
              ) : (
                <CirclePause size={13} className="auto-refresh-pause__hover" aria-hidden="true" />
              )}
            </button>
          )}
          {/* OFFでも設定を開けるため、無効な操作に見える薄い色にはしない。 */}
          <button
            ref={miniWindowTriggerRef}
            className="status-bar__btn"
            onClick={toggleMiniWindow}
            title={itemTitle}
            aria-label={itemTitle}
          >
            {!canPauseFromIcon && !canStartFromIcon && renderStatusIcon()}
            {
              // 変更理由: ステータスバー上で現在値が見えないと、
              // ミニウィンドウを開くまで更新間隔を確認できず操作往復が増えるため。
            }
            <span className="status-bar__btn-label">{intervalLabel}</span>
            {followLabel ? <span className="status-bar__btn-label">{followLabel}</span> : null}
          </button>
        </div>
      </StatusBarItem>

      {miniWindowAnchor && (
        <MiniWindow
          title={windowTitle}
          anchor={miniWindowAnchor}
          onClose={closeMiniWindow}
          triggerRef={miniWindowTriggerRef}
        >
          {panelKind === "thread" ? (
            <ThreadAutoRefreshPanelContent
              idPrefix={`thread-auto-refresh-${viewTab?.id ?? "current"}`}
              displayMode={displayMode}
              onDisplayModeChange={setDisplayMode}
              isEnabled={isEnabled}
              isOnThread={isOnThread}
              isAutoNextThreadEnabled={isAutoNextThreadEnabled}
              autoNextThreadMode={autoNextThreadMode}
              intervalSec={intervalSec}
              idleStopTimeoutValue={idleStopTimeoutValue}
              pauseAutoScrollOnPopup={pauseAutoScrollOnPopup}
              isDetailsOpen={isDetailsOpen}
              onDetailsOpenChange={setIsDetailsOpen}
              onAutoNextThreadToggle={() => setAutoNextThreadEnabled(!isAutoNextThreadEnabled)}
              onAutoNextThreadModeChange={setAutoNextThreadMode}
              onPauseAutoScrollOnPopupToggle={() =>
                setPauseAutoScrollOnPopup(!pauseAutoScrollOnPopup)
              }
              onToggle={toggle}
              onIntervalChange={setIntervalSec}
              onIdleStopTimeoutChange={setIdleStopTimeout}
            />
          ) : (
            <ThreadListAutoRefreshPanelContent
              isEnabled={isEnabled}
              intervalSec={intervalSec}
              onToggle={toggle}
              onIntervalChange={setIntervalSec}
            />
          )}
        </MiniWindow>
      )}
    </>
  );
};
