import "@testing-library/jest-dom/vitest";

import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { OVERLAY_STAGE_RECOVERY_DELAY_MS, OverlayStageBoundary } from "./OverlayStageBoundary";

const { logError } = vi.hoisted(() => ({ logError: vi.fn() }));

vi.mock("src/app/logger", () => ({ createLogger: () => ({ error: logError }) }));

describe("OverlayStageBoundary", () => {
  let shouldThrow = false;

  function Stage() {
    if (shouldThrow) throw new Error("描画の失敗");
    return <p>コメントの画面</p>;
  }

  function renderBoundary(onFailed: () => void) {
    return (
      <OverlayStageBoundary describeContext={() => ({ commentCount: 3 })} onFailed={onFailed}>
        <Stage />
      </OverlayStageBoundary>
    );
  }

  beforeEach(() => {
    vi.useFakeTimers();
    shouldThrow = false;
    logError.mockReset();
    // Reactが受け止めた例外をconsoleへ重ねて出すため、テストの出力を汚さないようにする。
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("描画の例外を状況と一緒に記録し、少し待って描画を作り直す", () => {
    const onFailed = vi.fn();
    const view = render(renderBoundary(onFailed));

    shouldThrow = true;
    view.rerender(renderBoundary(onFailed));

    expect(screen.queryByText("コメントの画面")).not.toBeInTheDocument();
    expect(onFailed).toHaveBeenCalledOnce();
    expect(logError).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ message: "描画の失敗" }),
      { commentCount: 3 },
      expect.any(String),
    );

    shouldThrow = false;
    act(() => {
      vi.advanceTimersByTime(OVERLAY_STAGE_RECOVERY_DELAY_MS);
    });
    expect(screen.getByText("コメントの画面")).toBeVisible();
  });

  it("作り直しても落ちる間は、間隔を空けて作り直しを繰り返す", () => {
    const onFailed = vi.fn();
    shouldThrow = true;
    render(renderBoundary(onFailed));
    expect(onFailed).toHaveBeenCalledTimes(1);

    act(() => {
      vi.advanceTimersByTime(OVERLAY_STAGE_RECOVERY_DELAY_MS - 1);
    });
    expect(onFailed).toHaveBeenCalledTimes(1);
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(onFailed).toHaveBeenCalledTimes(2);

    shouldThrow = false;
    act(() => {
      vi.advanceTimersByTime(OVERLAY_STAGE_RECOVERY_DELAY_MS);
    });
    expect(screen.getByText("コメントの画面")).toBeVisible();
  });
});
