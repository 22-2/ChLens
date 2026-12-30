import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import * as runtime from "src/app/platform/runtime";
import { useThreadDoubleClick } from "src/view/browser/pages/thread/use-thread-double-click";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const mocks = vi.hoisted(() => ({
  requestArchiveReplaySeek: vi.fn<(request: unknown) => Promise<void>>(),
}));

vi.mock("src/features/archive-replay/platform", () => ({
  requestArchiveReplaySeek: mocks.requestArchiveReplaySeek,
}));

const THREAD_URL = "https://example.com/test/read.cgi/live/1/";
const requestManualRefresh = vi.fn();
const toast = { error: vi.fn() };

function ThreadHarness({ isArchiveReplay = true }: { isArchiveReplay?: boolean }) {
  const handleDoubleClick = useThreadDoubleClick({
    isArchiveReplay,
    threadUrl: THREAD_URL,
    canRefresh: !isArchiveReplay,
    viewWindow: window,
    requestManualRefresh,
    toast,
  });
  return (
    <div onDoubleClick={handleDoubleClick}>
      <p>レス以外の場所</p>
      <article data-res-num={42}>
        <span>12:03:20</span>
        <span className="res__id">ID:fiction</span>
        <span className="res__rep res__rep--link">返信(2)</span>
        <p>架空の感想</p>
        <a href="https://example.com/article">リンク</a>
        <button type="button">返信先</button>
        <span className="res__thumb">サムネイル</span>
      </article>
      <article data-res-num={43} role="button">
        クリックして内容を表示
      </article>
      <div data-popup="true">
        <article data-res-num={7}>ポップアップのレス</article>
      </div>
    </div>
  );
}

describe("スレ画面のダブルクリック", () => {
  beforeEach(() => {
    mocks.requestArchiveReplaySeek.mockResolvedValue(undefined);
  });
  afterEach(() => {
    cleanup();
    window.getSelection()?.removeAllRanges();
    vi.restoreAllMocks();
    mocks.requestArchiveReplaySeek.mockReset();
    requestManualRefresh.mockReset();
    toast.error.mockReset();
  });

  it.each(["架空の感想", "12:03:20"])(
    "専用タブでは「%s」のどこを押しても、再生窓を前に出さずそのレスへ移動する",
    (text) => {
      render(<ThreadHarness />);
      fireEvent.doubleClick(screen.getByText(text));
      expect(mocks.requestArchiveReplaySeek).toHaveBeenCalledExactlyOnceWith({
        threadUrl: THREAD_URL,
        responseNumber: 42,
        background: true,
      });
      expect(requestManualRefresh).not.toHaveBeenCalled();
    },
  );

  it("ダブルクリックで選ばれた単語を残さない", () => {
    render(<ThreadHarness />);
    const text = screen.getByText("架空の感想");
    window.getSelection()?.selectAllChildren(text);
    expect(window.getSelection()?.toString()).toBe("架空の感想");
    fireEvent.doubleClick(text);
    expect(window.getSelection()?.rangeCount).toBe(0);
  });

  it.each([
    "ID:fiction",
    "返信(2)",
    "リンク",
    "返信先",
    "サムネイル",
    "クリックして内容を表示",
    "ポップアップのレス",
    "レス以外の場所",
  ])("「%s」では再生位置を動かさない", (text) => {
    render(<ThreadHarness />);
    fireEvent.doubleClick(screen.getByText(text));
    expect(mocks.requestArchiveReplaySeek).not.toHaveBeenCalled();
  });

  it("移動を求められなかったら、操作した窓へ知らせる", async () => {
    mocks.requestArchiveReplaySeek.mockRejectedValue(new Error("通知できません"));
    render(<ThreadHarness />);
    await act(async () => {
      fireEvent.doubleClick(screen.getByText("架空の感想"));
      await Promise.resolve();
    });
    expect(toast.error).toHaveBeenCalledWith("過去実況再生窓へ移動できませんでした");
  });

  it("通常のスレでは再読み込みし、Androidの連続タップでは何もしない", () => {
    const { rerender } = render(<ThreadHarness isArchiveReplay={false} />);
    fireEvent.doubleClick(screen.getByText("架空の感想"));
    expect(requestManualRefresh).toHaveBeenCalledTimes(1);
    expect(mocks.requestArchiveReplaySeek).not.toHaveBeenCalled();

    vi.spyOn(runtime, "isTauriAndroidBuild").mockReturnValue(true);
    rerender(<ThreadHarness />);
    fireEvent.doubleClick(screen.getByText("架空の感想"));
    expect(mocks.requestArchiveReplaySeek).not.toHaveBeenCalled();
  });
});
