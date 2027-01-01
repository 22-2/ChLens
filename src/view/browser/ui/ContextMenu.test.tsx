import "@testing-library/jest-dom/vitest";

import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { ViewSurfaceProvider } from "src/view/browser/hooks/use-view-surface";
import { ContextMenu } from "src/view/browser/ui/ContextMenu";
import { afterEach, expect, it, vi } from "vite-plus/test";

afterEach(cleanup);

it("チェック項目の状態を伝え、選択できる", async () => {
  const onSelect = vi.fn();
  render(
    <ContextMenu
      x={10}
      y={10}
      onClose={vi.fn()}
      enableKeyboardNavigation
      items={[
        { id: "visible", label: "板一覧", checked: true, onSelect },
        { id: "hidden", label: "画像一覧", checked: false },
      ]}
    />,
  );
  const item = await screen.findByRole("menuitemcheckbox", { name: "板一覧", checked: true });
  expect(
    screen.getByRole("menuitemcheckbox", { name: "画像一覧", checked: false }),
  ).toBeInTheDocument();
  fireEvent.click(item);
  expect(onSelect).toHaveBeenCalledOnce();
});

it("アクセスキーで対応する項目だけを実行する", async () => {
  const onSelect = vi.fn();
  const onClose = vi.fn();
  render(
    <ContextMenu
      x={10}
      y={10}
      onClose={onClose}
      items={[
        { id: "open", label: "新しいタブで開く", accessKey: "t", onSelect },
        { id: "disabled", label: "無効", accessKey: "e", disabled: true, onSelect },
      ]}
    />,
  );
  const menu = await screen.findByRole("menu");
  fireEvent.keyDown(menu, { key: "e" });
  expect(onSelect).not.toHaveBeenCalled();
  fireEvent.keyDown(menu, { key: "T" });
  expect(onSelect).toHaveBeenCalledOnce();
  expect(onClose).toHaveBeenCalledOnce();
});

it("サブメニューを、メニューを表示している窓へ描画する", async () => {
  const frame = document.createElement("iframe");
  document.body.appendChild(frame);
  const viewWindow = frame.contentWindow!;
  const viewDocument = frame.contentDocument!;
  const root = viewDocument.body.appendChild(viewDocument.createElement("div"));
  // 別窓のテーマはshellの内側だけに効くため、サブメニューもその中へ出す必要がある。
  root.className = "browser-shell";
  try {
    render(
      <ViewSurfaceProvider surface={{ window: viewWindow, document: viewDocument }}>
        <ContextMenu
          x={10}
          y={10}
          onClose={vi.fn()}
          items={[{ id: "copy", label: "コピー", submenu: [{ id: "url", label: "URL" }] }]}
        />
      </ViewSurfaceProvider>,
      { container: root, baseElement: viewDocument.body },
    );
    const view = within(viewDocument.body);
    fireEvent.pointerMove(await view.findByRole("menuitem", { name: "コピー" }), {
      pointerType: "mouse",
    });
    const item = await view.findByRole("button", { name: "URL" });
    expect(item.closest(".browser-shell")).toBe(root);
    expect(document.querySelector(".context-menu--submenu")).toBeNull();
  } finally {
    cleanup();
    frame.remove();
  }
});
