import "@testing-library/jest-dom/vitest";

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { cleanup } from "@testing-library/react";
import type React from "react";
import { useState } from "react";
import * as runtime from "src/app/platform/runtime";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { ResMediaGallery } from "./ResMediaGallery";

vi.mock("./ExternalImage", () => ({
  ExternalImage: (props: React.ComponentProps<"img">) => <img {...props} />,
}));

const mocks = vi.hoisted(() => ({ save: vi.fn(), success: vi.fn(), error: vi.fn() }));
vi.mock("../browser/image-save", () => ({ saveMediaImage: mocks.save }));
vi.mock("../browser/media-viewer-copy", () => ({ copyMediaImageWithNotice: vi.fn() }));
vi.mock("src/view/browser/hooks/use-toast", () => ({
  useToast: () => ({ success: mocks.success, error: mocks.error }),
}));
vi.mock("src/view/browser/hooks/use-config-boolean-setting", () => ({
  useConfigBooleanSetting: () => ({ value: false }),
}));
vi.mock("src/view/browser/hooks/use-config-number-setting", () => ({
  useConfigNumberSetting: () => ({ value: 5 }),
}));

const image1 = "https://example.com/1.png";
const image2 = "https://example.com/2.png";
function Gallery({
  onUrlClick = () => {},
  urls = [image1, image2],
}: {
  onUrlClick?: (...args: unknown[]) => void;
  urls?: string[];
}) {
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  return (
    <ResMediaGallery
      urls={urls}
      onUrlClick={onUrlClick}
      expandedImageUrls={expanded}
      onToggleImage={(url) =>
        setExpanded((old) => {
          const next = new Set(old);
          if (next.has(url)) next.delete(url);
          else next.add(url);
          return next;
        })
      }
    />
  );
}
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});
describe("レス内の画像展開", () => {
  it("スマホでは画像が1枚でもインライン展開せずビューアを開く", () => {
    const android = vi.spyOn(runtime, "isTauriAndroidBuild").mockReturnValue(true);
    try {
      const onUrlClick = vi.fn();
      render(<Gallery onUrlClick={onUrlClick} urls={[image1]} />);
      fireEvent.click(screen.getByRole("link", { name: image1 }));
      expect(onUrlClick).toHaveBeenCalledOnce();
      expect(document.querySelector(".res__inline-image")).toBeNull();
    } finally {
      android.mockRestore();
    }
  });
  it("画像が1枚のレスではクリックで展開して畳める", () => {
    render(<Gallery urls={[image1]} />);
    const thumbnail = screen.getByRole("img", { name: image1 });
    fireEvent.click(screen.getByRole("link", { name: image1 }));
    const expanded = document.querySelector(".res__inline-image")!;
    expect(expanded).toHaveClass("res__inline-image--loading");
    expect(thumbnail).toBeInTheDocument();
    expect(screen.getByRole("status", { name: "画像を展開中" })).toBeInTheDocument();
    fireEvent.load(expanded.querySelector("img")!);
    expect(expanded).not.toHaveClass("res__inline-image--loading");
    expect(screen.getByRole("button", { name: "画像を折りたたむ" })).toContainElement(
      expanded.querySelector("img"),
    );
    fireEvent.click(screen.getByRole("button", { name: "画像を折りたたむ" }));
    expect(screen.getByRole("link", { name: image1 })).toBeInTheDocument();
    expect(screen.queryByRole("status", { name: "画像を展開中" })).not.toBeInTheDocument();
  });
  it("展開画像の操作からビューアを開き、画像を縮小できる", () => {
    const onUrlClick = vi.fn();
    render(<Gallery onUrlClick={onUrlClick} urls={[image1]} />);
    fireEvent.click(screen.getByRole("link", { name: image1 }));
    fireEvent.load(document.querySelector(".res__inline-image img")!);
    fireEvent.click(screen.getByRole("button", { name: "ビューアで開く" }));
    expect(onUrlClick).toHaveBeenCalledWith(image1, [image1], 0, undefined, [image1]);
    expect(screen.getByRole("button", { name: "画像を折りたたむ" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "画像を縮小" }));
    expect(screen.getByRole("link", { name: image1 })).toBeInTheDocument();
  });
  it("展開画像の操作から、展開している画像を保存できる", async () => {
    mocks.save.mockResolvedValue(undefined);
    render(<Gallery urls={[image1]} />);
    // 保存を出すのは展開した画像の操作だけで、畳んだサムネイルには出さない。
    expect(screen.queryByRole("button", { name: "画像を保存" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("link", { name: image1 }));
    fireEvent.load(document.querySelector(".res__inline-image img")!);
    fireEvent.click(screen.getByRole("button", { name: "画像を保存" }));

    await waitFor(() => expect(mocks.save).toHaveBeenCalledExactlyOnceWith(image1));
    // 保存しても展開は畳まない。
    expect(screen.getByRole("button", { name: "画像を折りたたむ" })).toBeInTheDocument();
  });
  it("画像が複数あるレスではクリックでビューアを開く", () => {
    const onUrlClick = vi.fn();
    render(<Gallery onUrlClick={onUrlClick} />);
    fireEvent.click(screen.getByRole("link", { name: image2 }));
    expect(onUrlClick).toHaveBeenCalledWith(image2, [image1, image2], 0, undefined, [
      image1,
      image2,
    ]);
    expect(screen.queryByRole("button", { name: "画像を折りたたむ" })).not.toBeInTheDocument();
  });
  it("複数画像を一括保存し、失敗件数を通知する", async () => {
    mocks.save.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("失敗"));
    render(<Gallery />);
    fireEvent.click(screen.getByRole("button", { name: "このレスの画像をすべて保存" }));
    await waitFor(() =>
      expect(mocks.error).toHaveBeenCalledWith("画像 2 件のうち 1 件を保存できませんでした"),
    );
    expect(mocks.save.mock.calls.map(([url]) => url)).toEqual([image1, image2]);
  });
});
