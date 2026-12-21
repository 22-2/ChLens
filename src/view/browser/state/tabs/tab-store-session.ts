import { createLogger } from "src/app/logger";
import { getPageViewStateKey, isPageTypeRegistered } from "src/view/browser/page-type-definitions";
import {
  getBrowserSessionJson,
  setBrowserSessionJson,
} from "src/view/browser/state/tabs/browser-session-storage";
import { normalizeSidePanel } from "src/view/browser/state/tabs/side-panel-state";
import type { TabStoreState } from "src/view/browser/state/tabs/tab-store-types";
import {
  MAIN_WINDOW_ID,
  type PaneDirection,
  type WorkspaceWindow,
} from "src/view/browser/state/tabs/window-model";
import type { Page, Pane, PersistedTab, Tab, TabViewStates } from "src/view/browser/types";
import { createTabRuntimeState, ensurePaneHasTab } from "src/view/browser/types";

const logger = createLogger("view/browser");

// セッションJSONに書き出す形。タブは保存対象の項目だけを持つ。
interface PersistedPane {
  id: string;
  windowId: string;
  tabs: PersistedTab[];
  activeTabId: string;
}

interface PersistedTabStoreState {
  version: 2;
  windows: WorkspaceWindow[];
  panes: PersistedPane[];
  activePaneId: string;
  closedTabs: PersistedTab[];
  sidePanel?: TabStoreState["sidePanel"];
  bottomPanels?: TabStoreState["bottomPanels"];
}

// 旧セッションに残っている可能性がある項目。読み込み時の移行だけに使う。
// threadDisplayMode・自動更新・reloadKeyなどの旧項目は、許可した項目だけを取り出すため自然に捨てられる。
type LoadedTab = Partial<PersistedTab> & {
  id: string;
  // 旧セッションの常設ホームを通常タブへ移行するためだけに読み取る。
  locked?: boolean;
};

/**
 * 現在の履歴に残っているページの表示状態だけを保存する。
 *
 * 変更理由: viewStatesは開いたページごとに追記されるだけで削除されず、長く使うタブほど
 * 操作のたびに書き出すセッションJSONが肥大化していた。戻る・進むで到達できない
 * ページの状態は復元できないため、保存時に切り捨てる。
 */
function pruneViewStates(tab: PersistedTab): TabViewStates | undefined {
  if (!tab.viewStates) return undefined;
  // 未登録ページのキーは定義なしでは再構築できないため、後の再登録まで状態を保持する。
  if (tab.history.some((page) => !isPageTypeRegistered(page.type))) return tab.viewStates;
  const reachableKeys = new Set(tab.history.map((page) => getPageViewStateKey(page)));
  // 板一覧はサイドパネルからも使うため、通常ページの履歴がなくても表示状態を保つ。
  reachableKeys.add("boardList");
  const entries = Object.entries(tab.viewStates).filter(([key]) => reachableKeys.has(key));
  return entries.length > 0 ? Object.fromEntries(entries) : undefined;
}

export function toPersistedTab(tab: PersistedTab): PersistedTab {
  // 許可した項目だけを書き出し、TabRuntimeStateや将来の一時状態を保存しない。
  const viewStates = pruneViewStates(tab);
  return {
    id: tab.id,
    history: tab.history,
    currentIndex: tab.currentIndex,
    pinned: tab.pinned,
    ...(viewStates ? { viewStates } : {}),
  };
}

function toPersistedTabStoreState(state: TabStoreState): PersistedTabStoreState {
  return {
    version: 2,
    windows: state.windows.map((window) =>
      state.panes.some(
        (pane) => pane.id === state.activePaneId && (pane.windowId ?? MAIN_WINDOW_ID) === window.id,
      )
        ? { ...window, activePaneId: state.activePaneId }
        : window,
    ),
    // 空になったペインだけ補い、保存のたびにホームタブを増やさない。
    panes: state.panes.map((pane) => {
      const ensured = ensurePaneHasTab(pane);
      return {
        id: ensured.id,
        windowId: ensured.windowId ?? MAIN_WINDOW_ID,
        tabs: ensured.tabs.map(toPersistedTab),
        activeTabId: ensured.activeTabId,
      };
    }),
    activePaneId: state.activePaneId,
    closedTabs: state.closedTabs.map(toPersistedTab),
    ...(state.sidePanel ? { sidePanel: state.sidePanel } : {}),
    ...(state.bottomPanels
      ? {
          bottomPanels: Object.fromEntries(
            Object.entries(state.bottomPanels).filter(([id]) =>
              state.panes.some((pane) => pane.id === id),
            ),
          ),
        }
      : {}),
  };
}

// 保存形式を経由して一時状態を既定値へ戻す。RESTOREも保存・復元と同じ規則で扱う。
function fromPersistedTab(tab: PersistedTab): Tab {
  return { ...toPersistedTab(tab), ...createTabRuntimeState() };
}

export function sanitizeTabStoreState(state: TabStoreState): TabStoreState {
  const persisted = toPersistedTabStoreState(state);
  return {
    panes: persisted.panes.map((pane) => ({ ...pane, tabs: pane.tabs.map(fromPersistedTab) })),
    windows: persisted.windows,
    activePaneId: persisted.activePaneId,
    closedTabs: persisted.closedTabs.map(fromPersistedTab),
    ...(persisted.sidePanel ? { sidePanel: persisted.sidePanel } : {}),
    ...(persisted.bottomPanels ? { bottomPanels: persisted.bottomPanels } : {}),
  };
}

function normalizeLoadedTab(tab: LoadedTab): Tab {
  const { locked } = tab;
  // 旧常設ホーム・空の新規タブを通常ホームへ移し、固定状態とタブIDは独立して引き継ぐ。
  const oldHistory: Page[] = (tab.history ?? []).map((page) =>
    ["newTab", "boardTree"].includes(page.type) ? { type: "home", title: "ホーム" } : page,
  );
  const oldIndex = Math.max(0, Math.min(tab.currentIndex ?? 0, oldHistory.length - 1));
  const history: Page[] = [];
  let currentIndex = 0;
  oldHistory.forEach((page, index) => {
    // 板一覧から開いた板の戻る先をホームに統一するが、表示中の板一覧は復元する。
    if (
      page.type === "boardList" &&
      index !== oldIndex &&
      oldHistory[index + 1]?.type === "threadList"
    )
      return;
    if (index === oldIndex) currentIndex = history.length;
    history.push(page);
  });
  if (history[0]?.type !== "home") {
    history.unshift({ type: "home", title: "ホーム" });
    if (history.length > 1) currentIndex += 1;
  }
  return fromPersistedTab({
    id: tab.id,
    history,
    currentIndex,
    pinned: locked ? false : (tab.pinned ?? false),
    viewStates: tab.viewStates,
  });
}

// 保存済みJSONの形。旧形状（単一タブリスト）のセッションも読めるようにする。
/** 保存済みの窓の位置と大きさのうち、数値として使えるものだけを取り出す。 */
// 保存値は外部入力なので、既知の向き以外は捨てて左右並びの既定へ戻す。
function normalizeLoadedPaneDirection(value: unknown): PaneDirection | undefined {
  return value === "row" || value === "column" ? value : undefined;
}

function normalizeLoadedBounds(bounds: unknown): WorkspaceWindow["bounds"] | undefined {
  if (!bounds || typeof bounds !== "object") return undefined;
  const { left, top, width, height } = bounds as Record<string, unknown>;
  if (
    ![left, top, width, height].every(
      (value) => typeof value === "number" && Number.isFinite(value),
    )
  )
    return undefined;
  // 大きさが0以下の窓は開けないため、保存された位置ごと使わない。
  if ((width as number) <= 0 || (height as number) <= 0) return undefined;
  return {
    left: left as number,
    top: top as number,
    width: width as number,
    height: height as number,
  };
}

type LoadedTabStoreState = {
  panes?: (Omit<Pane, "tabs"> & { tabs: LoadedTab[] })[];
  activePaneId?: string;
  sidePanel?: TabStoreState["sidePanel"];
  bottomPanels?: TabStoreState["bottomPanels"];
  tabs?: LoadedTab[];
  activeTabId?: string;
  closedTabs?: LoadedTab[];
  windows?: WorkspaceWindow[];
};

/**
 * 保存形式の移行と実行時状態の除外をタブストア本体から分離する。
 *
 * 変更理由: reducerとセッションI/Oを同じモジュールに置くと、純粋なタブ操作の変更が
 * localStorageの互換性へ波及するため、復元・保存だけをこの境界で扱う。
 */
export function loadTabStoreSession(): TabStoreState | null {
  try {
    const raw = getBrowserSessionJson();
    if (!raw) return null;
    const parsed = JSON.parse(raw) as LoadedTabStoreState;

    // 新形状: panes を持つ
    if (parsed.panes?.length && parsed.activePaneId) {
      const panes = parsed.panes
        .filter((pane) => pane.tabs?.length > 0)
        .map((pane) =>
          ensurePaneHasTab({
            ...pane,
            tabs: pane.tabs.map((tab) => normalizeLoadedTab(tab)),
            activeTabId: pane.tabs.some((tab) => tab.id === pane.activeTabId)
              ? pane.activeTabId
              : pane.tabs[0].id,
          }),
        );
      if (panes.length === 0) return null;
      // 変更理由: 別窓の構成を保ったまま読み込み、窓を開く処理（WindowHost）に復元を任せる。
      // 窓の定義がない別窓のペインだけは、タブを失わないよう本窓へ集める。
      const savedAuxWindows = (parsed.windows ?? []).filter(
        (item) => item.kind === "aux" && item.id !== MAIN_WINDOW_ID,
      );
      const isRestorableWindowId = (windowId: string) =>
        savedAuxWindows.some((item) => item.id === windowId);
      const mainPanes = panes.filter(
        (pane) => (pane.windowId ?? MAIN_WINDOW_ID) === MAIN_WINDOW_ID,
      );
      const restoredAuxPanes = panes.filter((pane) =>
        isRestorableWindowId(pane.windowId ?? MAIN_WINDOW_ID),
      );
      const auxiliaryPanes = panes.filter(
        (pane) =>
          (pane.windowId ?? MAIN_WINDOW_ID) !== MAIN_WINDOW_ID &&
          !isRestorableWindowId(pane.windowId ?? MAIN_WINDOW_ID),
      );
      if (mainPanes.length === 0) {
        // 本窓のペインがないセッションでは、先頭の別窓のペインを本窓にする。
        const first = (restoredAuxPanes.shift() ?? auxiliaryPanes.shift())!;
        mainPanes.push({ ...first, windowId: MAIN_WINDOW_ID });
      }
      const mainWindow = parsed.windows?.find((item) => item.id === MAIN_WINDOW_ID);
      const preferredPaneId = mainWindow?.activePaneId ?? parsed.activePaneId;
      const mainPaneDirection = normalizeLoadedPaneDirection(mainWindow?.paneDirection);
      const activePaneId = mainPanes.some((pane) => pane.id === preferredPaneId)
        ? preferredPaneId
        : mainPanes[0].id;
      const restoredMainPanes = mainPanes.map((pane) =>
        pane.id === activePaneId
          ? { ...pane, tabs: [...pane.tabs, ...auxiliaryPanes.flatMap((aux) => aux.tabs)] }
          : pane,
      );
      const restoredPanes = [...restoredMainPanes, ...restoredAuxPanes];
      const restoredAuxWindows: WorkspaceWindow[] = savedAuxWindows.flatMap((item) => {
        const windowPanes = restoredAuxPanes.filter((pane) => pane.windowId === item.id);
        if (windowPanes.length === 0) return [];
        const savedActive = windowPanes.find((pane) => pane.id === item.activePaneId);
        const bounds = normalizeLoadedBounds(item.bounds);
        const paneDirection = normalizeLoadedPaneDirection(item.paneDirection);
        return [
          {
            id: item.id,
            kind: "aux" as const,
            activePaneId: (savedActive ?? windowPanes[0]).id,
            ...(paneDirection ? { paneDirection } : {}),
            ...(bounds ? { bounds } : {}),
          },
        ];
      });
      return {
        panes: restoredPanes,
        activePaneId,
        windows: [
          {
            id: MAIN_WINDOW_ID,
            kind: "main",
            activePaneId,
            ...(mainPaneDirection ? { paneDirection: mainPaneDirection } : {}),
          },
          ...restoredAuxWindows,
        ],
        closedTabs: (parsed.closedTabs ?? []).map((tab) => normalizeLoadedTab(tab)),
        ...(parsed.sidePanel ? { sidePanel: normalizeSidePanel(parsed.sidePanel) } : {}),
        ...(parsed.bottomPanels &&
        typeof parsed.bottomPanels === "object" &&
        !Array.isArray(parsed.bottomPanels)
          ? {
              bottomPanels: Object.fromEntries(
                Object.entries(parsed.bottomPanels).filter(([id]) =>
                  restoredPanes.some((pane) => pane.id === id),
                ),
              ),
            }
          : {}),
      };
    }

    // 旧形状: 単一タブリスト → 単一ペインへ移行
    if (parsed.tabs && parsed.tabs.length > 0 && parsed.activeTabId) {
      const tabs = parsed.tabs.map((tab) => normalizeLoadedTab(tab));
      const activeTabId = tabs.some((tab) => tab.id === parsed.activeTabId)
        ? parsed.activeTabId
        : tabs[0].id;
      const pane: Pane = ensurePaneHasTab({
        id: crypto.randomUUID(),
        tabs,
        activeTabId,
      });
      return {
        panes: [pane],
        activePaneId: pane.id,
        windows: [{ id: MAIN_WINDOW_ID, kind: "main", activePaneId: pane.id }],
        closedTabs: (parsed.closedTabs ?? []).map((tab) => normalizeLoadedTab(tab)),
      };
    }
  } catch (error) {
    logger.error("セッションの復元に失敗しました", error);
  }
  return null;
}

export function saveTabStoreSession(state: TabStoreState): void {
  try {
    void setBrowserSessionJson(JSON.stringify(toPersistedTabStoreState(state))).catch((error) => {
      logger.error("セッションの保存に失敗しました", error);
    });
  } catch (error) {
    // localStorage容量超過等でも、現在のタブ操作は継続できるようログだけ残す。
    logger.error("セッションの保存に失敗しました", error);
  }
}
