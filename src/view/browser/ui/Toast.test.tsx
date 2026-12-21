import "@testing-library/jest-dom/vitest";

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { toastStore } from "src/service-container/toast-store";
import { ToastProvider } from "src/view/browser/ui/Toast";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

vi.mock("src/view/browser/ui/use-toast-avoid-offset", () => ({
  useToastAvoidBottom: () => 0,
}));

describe("通知の操作", () => {
  afterEach(() => {
    cleanup();
    for (const record of toastStore.getSnapshot()) toastStore.dismiss(record.id);
  });

  it("通知本文のクリックで選んだ通知だけを閉じる", () => {
    render(<ToastProvider topOffset="0px" rightOffset="0px" />);
    act(() => {
      toastStore.info("一つ目の通知");
      toastStore.error("二つ目の通知");
    });

    fireEvent.click(screen.getByText("一つ目の通知"));

    expect(screen.queryByText("一つ目の通知")).not.toBeInTheDocument();
    expect(screen.getByText("二つ目の通知")).toBeInTheDocument();
  });

  it("閉じるボタンも引き続き使える", () => {
    render(<ToastProvider topOffset="0px" rightOffset="0px" />);
    act(() => toastStore.info("閉じる通知"));
    fireEvent.click(screen.getByRole("button", { name: "通知を閉じる" }));
    expect(screen.queryByText("閉じる通知")).not.toBeInTheDocument();
  });
});
