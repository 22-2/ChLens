import { renderHook } from "@testing-library/react";
import { useResInteractionHandlers } from "src/view/browser/pages/thread/use-res-interaction-handlers";
import { describe, expect, it, vi } from "vite-plus/test";

describe("レスのツリー操作", () => {
  it("アンカーを先頭までたどり、タップしたレスを強調して開く", () => {
    const addTreePopup = vi.fn();
    const hideAnchorPreviewImmediately = vi.fn();
    const closeNonContextPopups = vi.fn();
    const responses = [1, 2, 3].map((num) => ({
      num,
      name: "名",
      mail: "",
      date: "",
      message: "",
    }));
    const { result } = renderHook(() =>
      useResInteractionHandlers({
        indexes: {
          resMap: new Map(responses.map((res) => [res.num, res])),
          idIndex: new Map(),
          repIndex: new Map(),
          ancIndex: new Map([
            [3, new Set([2])],
            [2, new Set([1])],
          ]),
        },
        addTreePopup,
        addIdPopup: vi.fn(),
        showAnchorPreview: vi.fn(),
        hideAnchorPreview: vi.fn(),
        hideAnchorPreviewImmediately,
        clearAnchorPreviewHideTimer: vi.fn(),
        closeNonContextPopups,
        scrollToResponse: vi.fn(),
      }),
    );
    result.current.openRootReplyTreeAt(3, 42, 60);
    expect(hideAnchorPreviewImmediately).toHaveBeenCalledOnce();
    expect(closeNonContextPopups).toHaveBeenCalledOnce();
    expect(addTreePopup).toHaveBeenCalledWith(1, 42, 60, undefined, 0, 3);
  });
});
