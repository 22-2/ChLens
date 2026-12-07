import { act, fireEvent, render } from "@testing-library/react";
import { useRef } from "react";
import * as runtime from "src/app/platform/runtime";
import { usePullRefresh } from "src/view/browser/hooks/use-pull-refresh";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

function Harness({
  edge,
  refresh,
  loading = false,
  error = null,
}: {
  edge: "top" | "bottom";
  refresh: () => boolean;
  loading?: boolean;
  error?: string | null;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const pull = usePullRefresh({
    containerRef: ref,
    edge,
    enabled: true,
    loading,
    error,
    scopeKey: "test",
    onRefresh: refresh,
  });
  return (
    <div ref={ref} data-testid="scroll">
      <span>{pull.state}</span>
    </div>
  );
}
describe("引っ張って更新", () => {
  afterEach(() => vi.restoreAllMocks());
  it.each([
    ["top", 100, 200],
    ["bottom", 200, 100],
  ] as const)("%s端で閾値を超えて離したら更新する", (edge, from, to) => {
    vi.spyOn(runtime, "isTauriAndroidBuild").mockReturnValue(true);
    const refresh = vi.fn(() => true);
    const view = render(<Harness edge={edge} refresh={refresh} />);
    const element = view.getByTestId("scroll");
    fireEvent.touchStart(element, { touches: [{ identifier: 1, clientX: 10, clientY: from }] });
    fireEvent.touchMove(element, { touches: [{ identifier: 1, clientX: 10, clientY: to }] });
    expect(view.getByText("ready")).toBeTruthy();
    expect(element.style.getPropertyValue("--pull-refresh-offset")).toBe(
      edge === "top" ? "0 50px" : "0 -50px",
    );
    expect(element.classList.contains("pull-refresh-container--dragging")).toBe(true);
    fireEvent.touchEnd(element, {
      touches: [],
      changedTouches: [{ identifier: 1, clientX: 10, clientY: to }],
    });
    expect(refresh).toHaveBeenCalledOnce();
    expect(element.style.getPropertyValue("--pull-refresh-offset")).toBe("");
    expect(element.classList.contains("pull-refresh-container--dragging")).toBe(false);
    expect(view.getByText("refreshing")).toBeTruthy();
    view.rerender(<Harness edge={edge} refresh={refresh} loading />);
    view.rerender(<Harness edge={edge} refresh={refresh} error="失敗" />);
    expect(view.getByText("error")).toBeTruthy();
    view.unmount();
  });
  it("短い操作やキャンセルでは更新しない", () => {
    vi.spyOn(runtime, "isTauriAndroidBuild").mockReturnValue(true);
    const refresh = vi.fn(() => true);
    const view = render(<Harness edge="top" refresh={refresh} />);
    const element = view.getByTestId("scroll");
    fireEvent.touchStart(element, { touches: [{ identifier: 1, clientX: 0, clientY: 0 }] });
    fireEvent.touchMove(element, { touches: [{ identifier: 1, clientX: 0, clientY: 30 }] });
    act(() => {
      fireEvent.touchCancel(element);
    });
    expect(refresh).not.toHaveBeenCalled();
    expect(element.style.getPropertyValue("--pull-refresh-offset")).toBe("");
    expect(view.getByText("idle")).toBeTruthy();
    view.unmount();
  });
});
