import { useCallback, useEffect, useLayoutEffect, useState } from "react";
import { registerFilterOpen, registerFilterToggle } from "src/view/browser/extension/page-actions";
import { useViewSurface } from "src/view/browser/hooks/use-view-surface";
import {
  setFilterToolbarOpen,
  setFilterToolbarPinned,
} from "src/view/browser/utils/filter-toolbar-open-state";

const SEARCH_TOGGLE_EVENT = "thread-search-toggle";

export type TopBarMode = "none" | "filter";

/** フィルタバーをスレ上端に置くか、画面上端へ移すか。 */
export type FilterBarPlacement = "thread" | "viewport";

interface UseThreadTopBarParams {
  tabId: string;
  isActive: boolean;
  searchQuery: string;
  setSearchQuery: (query: string) => void;
  clearFilter: () => void;
  hasActiveFilter?: boolean;
  /** 設定がONのとき、バーを常時表示し、閉じる操作を受け付けない。フィルタボタンは上端の切り替えだけを行う。 */
  pinnedOpen?: boolean;
}

interface UseThreadTopBarResult {
  activeTopBar: TopBarMode;
  filterBarPlacement: FilterBarPlacement;
  closeTopBar: () => void;
  closeTopBarPreservingFilter: () => void;
  openFilterToolbar: () => void;
  searchFocusKey: number;
  /** 設定で開いた直後は、閲覧中のキー操作を奪わないよう入力欄へフォーカスしない。 */
  suppressInitialFocus: boolean;
}

export function useThreadTopBar({
  tabId,
  isActive,
  searchQuery,
  setSearchQuery,
  clearFilter,
  hasActiveFilter = false,
  pinnedOpen = false,
}: UseThreadTopBarParams): UseThreadTopBarResult {
  const { window: viewWindow } = useViewSurface();
  const [selectedTopBar, setActiveTopBarState] = useState<TopBarMode>(() =>
    searchQuery.trim() !== "" || hasActiveFilter || pinnedOpen ? "filter" : "none",
  );
  // 変更理由: 設定がONのときは状態に関係なく常に開いた表示にし、閉じる操作を効かせない。
  // 状態は保持したままなので、設定をOFFに戻したときは直前の表示状態へ戻る。
  // 変更理由: 検索語やフィルタが有効なあいだは、絞り込み中であることを見失わないよう、
  // 閉じる操作の状態に関係なくバーを表示し続ける。
  const isFilterActive = searchQuery.trim() !== "" || hasActiveFilter;
  const activeTopBar: TopBarMode = pinnedOpen || isFilterActive ? "filter" : selectedTopBar;
  const [searchFocusKey, setSearchFocusKey] = useState(0);
  // 検索語やフィルタが無く、設定で開いた直後に限りフォーカスを移さない。
  const [suppressInitialFocus, setSuppressInitialFocus] = useState(
    () => pinnedOpen && searchQuery.trim() === "" && !hasActiveFilter,
  );
  // 変更理由: 画面上端への移動は開いている間だけ有効にし、閉じたら次回は必ずスレ上端から開く。
  const [filterBarPlacement, setFilterBarPlacement] = useState<FilterBarPlacement>("thread");
  // 利用者の操作でバーの状態が変わったら、以降は通常どおり入力欄へフォーカスする。
  const setActiveTopBar = useCallback((mode: TopBarMode) => {
    setSuppressInitialFocus(false);
    if (mode === "none") {
      setFilterBarPlacement("thread");
    }
    setActiveTopBarState(mode);
  }, []);

  useEffect(() => {
    setFilterToolbarOpen(tabId, activeTopBar === "filter");
    return () => {
      setFilterToolbarOpen(tabId, false);
    };
  }, [activeTopBar, tabId]);

  useEffect(() => {
    // 常時表示のときは開閉ボタンを隠すため、NavigationBarへ状態を伝える。
    setFilterToolbarPinned(tabId, pinnedOpen);
    return () => {
      setFilterToolbarPinned(tabId, false);
    };
  }, [pinnedOpen, tabId]);

  const closeTopBar = useCallback(() => {
    if (pinnedOpen) {
      return;
    }
    if (searchQuery) {
      setSearchQuery("");
    }
    // 変更理由: 手動でフィルタバーを閉じた後に見えているレスと内部の絞り込み状態が
    // 食い違わないよう、検索語とフィルタ条件を同じクローズ操作で解除する。
    clearFilter();
    setActiveTopBar("none");
  }, [clearFilter, pinnedOpen, searchQuery, setActiveTopBar, setSearchQuery]);

  const closeTopBarPreservingFilter = useCallback(() => {
    // 変更理由: ホイールで閉じる操作はツールバーの表示だけを戻し、
    // 入力済みの検索語による絞り込みは維持する。常時表示のときと、
    // 絞り込みが有効でバーを表示し続けるときは閉じない。
    if (pinnedOpen || isFilterActive) {
      return;
    }
    setActiveTopBar("none");
  }, [isFilterActive, pinnedOpen, setActiveTopBar]);

  const toggleFilterToolbar = useCallback(() => {
    // 変更理由: フィルタボタンは「閉じる → スレ上端 → 画面上端」の順に切り替える。
    // 常時表示のときは閉じる状態が無いため、スレ上端と画面上端を行き来する。
    if (activeTopBar !== "filter") {
      setActiveTopBar("filter");
      return;
    }
    if (filterBarPlacement === "thread") {
      setFilterBarPlacement("viewport");
      return;
    }
    if (pinnedOpen) {
      setFilterBarPlacement("thread");
      return;
    }
    closeTopBar();
  }, [activeTopBar, closeTopBar, filterBarPlacement, pinnedOpen, setActiveTopBar]);

  const openFilterToolbar = useCallback(() => {
    // 変更理由: ホイールなどの「開くだけでよい」導線では toggle だと閉じ戻り得るため、
    // 明示的な open API を用意して入力欄の表示を安定させる。
    setActiveTopBar("filter");
  }, [setActiveTopBar]);

  const openFilterToolbarForSearch = useCallback(() => {
    // 検索は独立バーではなく同じツールバー内で開き、
    // スクロール中でも即入力欄へ移れるよう focus 用キーを更新する。
    setActiveTopBar("filter");
    setSearchFocusKey((prev) => prev + 1);
  }, [setActiveTopBar]);

  useEffect(() => {
    const handleSearchToggle = () => {
      openFilterToolbarForSearch();
    };
    viewWindow.addEventListener(SEARCH_TOGGLE_EVENT, handleSearchToggle);
    return () => viewWindow.removeEventListener(SEARCH_TOGGLE_EVENT, handleSearchToggle);
  }, [openFilterToolbarForSearch, viewWindow]);

  // 描画後に遅れて走るEffectでは、旧ページの解除より先に新ページの登録が走り得るため、同期して切り替える。
  useLayoutEffect(() => {
    // 非表示のタブは操作を受けず、画面終了時には古いハンドラーを解除する。
    if (!isActive) return;
    const disposeToggle = registerFilterToggle(viewWindow, tabId, toggleFilterToolbar);
    // レス数の表示は、閉じる時に絞り込みを解除しない開く操作だけを使う。
    const disposeOpen = registerFilterOpen(viewWindow, tabId, openFilterToolbar);
    return () => {
      disposeToggle();
      disposeOpen();
    };
  }, [isActive, openFilterToolbar, tabId, toggleFilterToolbar, viewWindow]);

  return {
    activeTopBar,
    filterBarPlacement,
    closeTopBar,
    closeTopBarPreservingFilter,
    openFilterToolbar,
    searchFocusKey,
    suppressInitialFocus,
  };
}
