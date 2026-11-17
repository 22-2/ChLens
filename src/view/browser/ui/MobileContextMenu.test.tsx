import "@testing-library/jest-dom/vitest";

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MobileContextMenu } from "src/view/browser/ui/MobileContextMenu";
import { afterEach, expect, it, vi } from "vite-plus/test";

afterEach(cleanup);

it("項目の追加操作を開き、戻ってから元の項目を選べる", () => {
  const select = vi.fn();
  const onClose = vi.fn();
  render(
    <MobileContextMenu
      onClose={onClose}
      items={[
        {
          id: "tab",
          label: "閉じたタブ",
          onSelect: select,
          contextItems: [{ id: "copy", label: "タイトルをコピー", onSelect: vi.fn() }],
        },
      ]}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "閉じたタブのその他の操作" }));
  expect(screen.getByRole("button", { name: "タイトルをコピー" })).toBeInTheDocument();
  fireEvent.keyDown(document, { key: "Escape" });
  expect(screen.getByRole("button", { name: "閉じたタブ" })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "閉じたタブ" }));
  expect(select).toHaveBeenCalledOnce();
  expect(onClose).toHaveBeenCalledOnce();
});
