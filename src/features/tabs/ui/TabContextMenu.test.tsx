import "@testing-library/jest-dom/vitest";

import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { TabContextMenu } from "src/features/tabs/ui/TabContextMenu";
import { container } from "src/service-container";
import { getCurrentPage, type Tab } from "src/view/browser/types";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const { copyTextMock, dispatchMock, threadTab, secondTab, closedTabs, extraPanes } = vi.hoisted(
  () => ({
    closedTabs: [] as Tab[],
    extraPanes: [] as Array<{ id: string; tabs: Tab[]; activeTabId: string }>,
    copyTextMock: vi.fn<() => Promise<void>>(),
    dispatchMock: vi.fn(),
    threadTab: {
      id: "tab-1",
      history: [
        {
          type: "thread" as const,
          title: "Current Thread",
          threadUrl: "https://example.com/test/read.cgi/software/123/",
        },
      ],
      currentIndex: 0,
      pinned: false,
      reloadKey: 0,
      autoRefreshEnabled: false,
      autoRefreshPageKey: null,
    } satisfies Tab,
    secondTab: {
      id: "tab-2",
      history: [
        {
          type: "boardList" as const,
          title: "Other Tab",
        },
      ],
      currentIndex: 0,
      pinned: false,
      reloadKey: 0,
      autoRefreshEnabled: false,
      autoRefreshPageKey: null,
    } satisfies Tab,
  }),
);

vi.mock("src/view/browser/utils/clipboard", async (importOriginal) => {
  const actual = await importOriginal<typeof import("src/view/browser/utils/clipboard")>();
  return { ...actual, copyText: copyTextMock };
});

vi.mock("src/view/browser/state/tabs/use-tab-store", () => ({
  useTabStore: () => ({
    state: {
      tabs: [threadTab, secondTab],
      closedTabs,
    },
    paneId: "pane-1",
    stateRef: {
      current: {
        panes: [
          { id: "pane-1", tabs: [threadTab, secondTab], activeTabId: threadTab.id },
          ...extraPanes,
        ],
        activePaneId: "pane-1",
        windows: [{ id: "main", kind: "main", activePaneId: "pane-1" }],
        closedTabs: [],
      },
    },
    dispatch: dispatchMock,
  }),
}));

/** サブメニューの親はRadixがmenuitemとして公開し、ポインター種別を見て開く。 */
async function openSubmenu(name: string): Promise<HTMLElement> {
  fireEvent.pointerMove(screen.getByRole("menuitem", { name }), { pointerType: "mouse" });
  return waitFor(() => {
    const submenu = document.querySelector<HTMLElement>(".context-menu--submenu");
    if (!submenu) throw new Error(`サブメニューが開いていません: ${name}`);
    return submenu;
  });
}

/** 区切り線を「---」として、メニュー直下の並びを読む。 */
function readMenuRows(): string[] {
  const menu = document.querySelector(".context-menu:not(.context-menu--submenu)");
  return Array.from(menu?.children ?? []).map((row) =>
    row.classList.contains("context-menu__separator") ? "---" : (row.textContent ?? ""),
  );
}

describe("TabContextMenu", () => {
  beforeEach(() => {
    // コピー後の通知まで実行されるため、テストでも通知サービスを登録する。
    container.toast = { notify: vi.fn(), success: vi.fn(), error: vi.fn(), info: vi.fn() };
    copyTextMock.mockResolvedValue();
    container.bookmark = {
      promiseFirstScan: Promise.resolve(true),
      ready: vi.fn(async () => undefined),
      getAll: vi.fn(() => []),
      import: vi.fn(async () => true),
      get: vi.fn(),
      add: vi.fn(),
      remove: vi.fn(),
      clearReadState: vi.fn(),
      updateResCount: vi.fn(),
      updateExpired: vi.fn(),
      getByBoard: vi.fn(),
      getAllBoards: vi.fn(() => []),
    };
  });

  afterEach(() => {
    cleanup();
    copyTextMock.mockReset();
    dispatchMock.mockReset();
    closedTabs.length = 0;
    extraPanes.length = 0;
  });

  it("閉じたタブをサブメニューへまとめ、選択したページへ遷移する", async () => {
    closedTabs.push(secondTab, threadTab);
    render(<TabContextMenu tab={threadTab} position={{ x: 10, y: 10 }} onClose={vi.fn()} />);
    // サブメニューの親はRadixがmenuitemとして公開し、ポインター種別を見て開く。
    const reopen = screen.getByRole("menuitem", { name: "閉じたタブを開く" });
    expect(reopen.querySelector(".context-menu__submenu-indicator")).toBeInTheDocument();
    fireEvent.pointerMove(reopen, { pointerType: "mouse" });
    expect(await screen.findByRole("button", { name: "Other Tab" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Current Thread" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Current Thread" }));
    expect(dispatchMock).toHaveBeenCalledWith({
      type: "NAVIGATE",
      page: getCurrentPage(threadTab),
    });
  });

  it.each([
    ["次スレ候補を検索", "next"],
    ["関連スレを検索", "related"],
  ])("%sを対象タブで開始する", (label, searchType) => {
    const listener = vi.fn();
    window.addEventListener("chlens:tab-thread-search", listener);
    render(<TabContextMenu tab={threadTab} position={{ x: 10, y: 10 }} onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: label }));
    expect(listener.mock.calls[0][0].detail).toEqual({
      tabId: threadTab.id,
      paneId: "pane-1",
      searchType,
    });
    expect(dispatchMock).toHaveBeenCalledWith({
      type: "SELECT_TAB",
      tabId: threadTab.id,
      paneId: "pane-1",
    });
    window.removeEventListener("chlens:tab-thread-search", listener);
  });

  it("スレッドのタブでは、操作をまとまりごとに並べ、削除を最下部に離す", () => {
    render(<TabContextMenu tab={threadTab} position={{ x: 10, y: 10 }} onClose={vi.fn()} />);
    expect(readMenuRows()).toEqual([
      "タブを閉じる",
      "まとめて閉じる",
      "---",
      "ブックマークに追加",
      "コピー",
      "次スレ候補を検索",
      "関連スレを検索",
      "板を開く",
      "ブラウザで開く",
      "---",
      "タブを固定",
      "別窓で開く",
      "ペイン",
      "---",
      "閉じたタブを開く",
      "---",
      "スレログと閲覧履歴を削除してタブを閉じる",
    ]);
  });

  it("スレッド以外のタブで使えるペイン操作がなければ、空のまとまりと余分な区切り線を出さない", () => {
    // 直下にタブがなく分割もしていないので、ペインの項目は出ない。
    render(<TabContextMenu tab={secondTab} position={{ x: 10, y: 10 }} onClose={vi.fn()} />);
    expect(readMenuRows()).toEqual([
      "タブを閉じる",
      "まとめて閉じる",
      "---",
      "タブを固定",
      "別窓で開く",
      "---",
      "閉じたタブを開く",
    ]);
  });

  it("分割中のタブからペインの統合を指示できる", async () => {
    extraPanes.push({ id: "pane-2", tabs: [], activeTabId: "" });
    render(<TabContextMenu tab={threadTab} position={{ x: 10, y: 10 }} onClose={vi.fn()} />);
    const submenu = await openSubmenu("ペイン");
    fireEvent.click(within(submenu).getByRole("button", { name: "分割を解除" }));
    expect(dispatchMock).toHaveBeenCalledWith({ type: "CLOSE_PANE", paneId: "pane-1" });
  });

  it("コマンドへ移動した項目をタブメニューに表示しない", () => {
    render(<TabContextMenu tab={threadTab} position={{ x: 10, y: 10 }} onClose={vi.fn()} />);

    expect(screen.queryByRole("button", { name: "すべて閉じる" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "右のペインで開く" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "datのURLをコピー" })).not.toBeInTheDocument();
  });

  it.each([
    ["他のタブ", "CLOSE_OTHER_TABS"],
    ["下のタブ", "CLOSE_RIGHT_TABS"],
  ])("「まとめて閉じる」の%sを対象ペインに実行する", async (label, type) => {
    render(<TabContextMenu tab={threadTab} position={{ x: 10, y: 10 }} onClose={vi.fn()} />);
    const submenu = await openSubmenu("まとめて閉じる");
    fireEvent.click(within(submenu).getByRole("button", { name: label }));
    expect(dispatchMock).toHaveBeenCalledWith({ type, tabId: threadTab.id, paneId: "pane-1" });
  });

  it.each([
    ["スレタイ＆URL", "Current Thread\nhttps://example.com/test/read.cgi/software/123/"],
    ["Markdownリンク", "[Current Thread](https://example.com/test/read.cgi/software/123/)"],
  ])("「コピー」の%sで対象スレの情報をコピーする", async (label, text) => {
    render(<TabContextMenu tab={threadTab} position={{ x: 10, y: 10 }} onClose={vi.fn()} />);
    const submenu = await openSubmenu("コピー");
    fireEvent.click(within(submenu).getByRole("button", { name: label }));
    expect(copyTextMock).toHaveBeenLastCalledWith(
      text,
      expect.objectContaining({
        window: expect.any(Object),
        document: expect.any(Object),
      }),
    );
  });

  it("閉じる操作を対象タブのコマンドとして実行する", () => {
    render(<TabContextMenu tab={threadTab} position={{ x: 10, y: 10 }} onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "タブを閉じる" }));
    expect(dispatchMock).toHaveBeenCalledWith({
      type: "CLOSE_TAB",
      tabId: threadTab.id,
      paneId: "pane-1",
    });
  });
});
