import "@testing-library/jest-dom/vitest";

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import * as runtime from "src/app/platform/runtime";
import { SidePanelExtract } from "src/features/thread/ui/SidePanelExtract";
import { registerThreadResInteractions } from "src/view/browser/state/thread-res-interactions";
import { publishThreadSnapshot, useThreadSnapshots } from "src/view/browser/state/thread-snapshot";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const mocks = vi.hoisted(() => ({ query: "", update: vi.fn(), jump: vi.fn() }));
vi.mock("src/view/browser/state/tabs/use-tab-store", () => ({
  useTabViewState: () => ({ state: { sidePanelExtractQuery: mocks.query }, update: mocks.update }),
  useTabDispatch: () => vi.fn(),
}));
vi.mock("src/view/browser/utils/thread-read-state", () => ({ requestThreadResJump: mocks.jump }));
// 本文の画像・リンクは拡張機能のプラットフォームに依存するため、この試験では読み込まない。
vi.mock("src/app/platform/index", () => ({ platform: {} }));
// URLの処理は拡張機能のプラットフォームに依存するため、この試験では置き換える。
vi.mock("src/view/browser/hooks/use-url-handlers", () => ({
  useUrlHandlers: () => ({
    handleUrlClick: vi.fn(),
    handleUrlContextMenu: vi.fn(),
    openPopupUrlContextMenu: vi.fn(),
  }),
}));
const page = { type: "thread" as const, title: "スレ", threadUrl: "https://example.com/thread" };

describe("抽出レス", () => {
  beforeEach(() => {
    // jsdomにはレイアウトがないため、スクロール領域の大きさを与える。
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(400);
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(300);
  });
  afterEach(() => {
    cleanup();
    mocks.query = "";
    vi.restoreAllMocks();
    vi.clearAllMocks();
    useThreadSnapshots.setState({ entries: new Map() });
  });
  it("空欄なら全レスを表示し、入力をタブの状態へ保存する", () => {
    publishThreadSnapshot("tab", Symbol(), {
      threadUrl: page.threadUrl,
      responses: [{ num: 1, name: "名", mail: "", date: "", message: "テスト本文" }],
      visibleResponses: [{ num: 1, name: "名", mail: "", date: "", message: "テスト本文" }],
      updatedAt: 0,
      replyIndex: new Map(),
      messageProtocol: "https:",
      blurredResNums: new Set<number>(),
      imageBlurRadius: 4,
      loading: false,
      error: null,
      expired: false,
    });
    render(<SidePanelExtract tabId="tab" page={page} />);
    expect(screen.getByText("テスト本文")).toBeInTheDocument();
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "本文" } });
    expect(mocks.update).toHaveBeenCalledWith({ sidePanelExtractQuery: "本文" });
  });
  it("本文の一致を強調し、クリックしてもスレへジャンプしない", () => {
    mocks.query = "ﾃｽﾄ";
    publishThreadSnapshot("tab", Symbol(), {
      threadUrl: page.threadUrl,
      responses: [{ num: 1, name: "名", mail: "", date: "", message: "テスト本文" }],
      visibleResponses: [{ num: 1, name: "名", mail: "", date: "", message: "テスト本文" }],
      updatedAt: 0,
      replyIndex: new Map(),
      messageProtocol: "https:",
      blurredResNums: new Set<number>(),
      imageBlurRadius: 4,
      loading: false,
      error: null,
      expired: false,
    });
    render(<SidePanelExtract tabId="tab" page={page} />);
    expect(screen.getByText("テスト").tagName).toBe("MARK");
    fireEvent.click(screen.getByText("テスト"));
    expect(mocks.jump).not.toHaveBeenCalled();
  });
  it("アンカーの欠損・NGと返信数を示し、共有ポップアップを呼び出す", () => {
    const showAnchor = vi.fn();
    const hideAnchor = vi.fn();
    const openReplies = vi.fn();
    const openRootReplyTree = vi.fn();
    const unregister = registerThreadResInteractions("tab", page.threadUrl, {
      showAnchor,
      hideAnchor,
      openReplies,
      openRootReplyTree,
    });
    const responses = [
      { num: 1, name: "名", mail: "", date: "", message: "最初" },
      { num: 2, name: "名", mail: "", date: "", message: "&gt;&gt;1 &gt;&gt;3 &gt;&gt;99" },
      { num: 3, name: "名", mail: "", date: "", message: "NG", ng: { type: "word" } },
    ];
    publishThreadSnapshot("tab", Symbol(), {
      threadUrl: page.threadUrl,
      responses,
      visibleResponses: responses.slice(0, 2),
      replyIndex: new Map([[1, new Set([2])]]),
      updatedAt: 0,
      messageProtocol: "https:",
      blurredResNums: new Set(),
      imageBlurRadius: 4,
      loading: false,
      error: null,
      expired: false,
    });
    render(<SidePanelExtract tabId="tab" page={page} />);
    const anchor = screen.getByRole("link", { name: ">>1" });
    expect(screen.getByRole("link", { name: ">>3" })).toHaveClass("anchor--ng-target");
    expect(screen.getByRole("link", { name: ">>99" })).toHaveClass("anchor--missing-target");
    fireEvent.mouseOver(anchor);
    expect(showAnchor).toHaveBeenCalledWith([1], expect.anything(), ">>1");
    fireEvent.click(anchor);
    expect(mocks.jump).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "返信(1)" }), {
      clientX: 20,
      clientY: 30,
      detail: 1,
    });
    expect(openReplies).toHaveBeenCalledWith(1, 20, 30);
    vi.spyOn(runtime, "isTauriAndroidBuild").mockReturnValue(true);
    fireEvent.click(screen.getByText("最初"), { clientX: 45, clientY: 55, detail: 1 });
    expect(openRootReplyTree).toHaveBeenCalledWith(1, 45, 55);
    openRootReplyTree.mockClear();
    fireEvent.click(anchor.closest(".side-panel__response")!, {
      clientX: 45,
      clientY: 55,
      detail: 1,
    });
    expect(openRootReplyTree).toHaveBeenCalledWith(2, 45, 55);
    expect(openReplies).toHaveBeenCalledTimes(1);
    fireEvent.click(anchor);
    expect(openRootReplyTree).toHaveBeenCalledTimes(1);
    unregister();
  });
  it("多数のレスは表示範囲だけを描画する", () => {
    const responses = Array.from({ length: 100 }, (_, index) => ({
      num: index + 1,
      name: "名",
      mail: "",
      date: "",
      message: `本文${index + 1}`,
    }));
    publishThreadSnapshot("tab", Symbol(), {
      threadUrl: page.threadUrl,
      responses,
      visibleResponses: responses,
      updatedAt: 0,
      replyIndex: new Map(),
      messageProtocol: "https:",
      blurredResNums: new Set<number>(),
      imageBlurRadius: 4,
      loading: false,
      error: null,
      expired: false,
    });
    render(<SidePanelExtract tabId="tab" page={page} />);
    expect(screen.getByText("100 件")).toBeInTheDocument();
    expect(screen.getByText("本文1")).toBeInTheDocument();
    expect(screen.queryByText("本文100")).not.toBeInTheDocument();
  });
  it("別スレの結果を表示しない", () => {
    mocks.query = "本文";
    publishThreadSnapshot("tab", Symbol(), {
      threadUrl: "https://example.com/other",
      responses: [{ num: 1, name: "名", mail: "", date: "", message: "本文" }],
      visibleResponses: [{ num: 1, name: "名", mail: "", date: "", message: "本文" }],
      updatedAt: 0,
      replyIndex: new Map(),
      messageProtocol: "https:",
      blurredResNums: new Set<number>(),
      imageBlurRadius: 4,
      loading: false,
      error: null,
      expired: false,
    });
    render(<SidePanelExtract tabId="tab" page={page} />);
    expect(screen.getByText("スレッドの情報を取得できません。")).toBeInTheDocument();
    // 検索条件の切り替えボタンは出るため、レスの操作（返信の一覧）が無いことだけを確かめる。
    expect(screen.queryByRole("button", { name: /返信/ })).not.toBeInTheDocument();
  });
});
