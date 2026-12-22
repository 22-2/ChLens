import "@testing-library/jest-dom/vitest";

import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const manualImageLoadingMock = vi.hoisted(() => ({ value: false }));
const requestMediaImageDownloadMock = vi.hoisted(() =>
  vi.fn<(key: string, url: string) => Promise<void>>(),
);
const copyMediaImageMock = vi.hoisted(() => vi.fn<(rawUrl: string) => Promise<void>>());
vi.mock("src/view/browser/hooks/use-config-boolean-setting", () => ({
  useConfigBooleanSetting: (key: string) => ({
    value: key === "manual_image_loading" && manualImageLoadingMock.value,
    setValue: vi.fn(),
  }),
}));
vi.mock("src/view/browser/hooks/use-config-number-setting", () => ({
  useConfigNumberSetting: () => ({ value: 5, setValue: vi.fn() }),
}));
vi.mock("../browser/image-download-preflight", () => ({
  allowImageWithinCurrentLimit: vi.fn(),
  requestMediaImageDownload: requestMediaImageDownloadMock,
}));
vi.mock("../browser/media-viewer-copy", () => ({
  copyMediaImageWithNotice: (rawUrl: string) => copyMediaImageMock(rawUrl),
}));

import { imgurVideoResolver } from "../application/imgur-album";
import { twitterPostResolver } from "../application/twitter-post";
import { addImageMenuProvider } from "../browser/image-menu-contributions";
import { useImageHashStore } from "../browser/use-image-hash-store";
import { useImageUnblurStore } from "../browser/use-image-unblur-store";
import { useMediaImageStore } from "../browser/use-media-image-store";
import { ResMediaGallery } from "./ResMediaGallery";

beforeEach(() => {
  requestMediaImageDownloadMock.mockReset();
  requestMediaImageDownloadMock.mockImplementation((key, url) => {
    useMediaImageStore.getState().requestImage(key, url);
    return Promise.resolve();
  });
});

afterEach(() => {
  cleanup();
  manualImageLoadingMock.value = false;
  useMediaImageStore.setState({ images: new Map() });
  useImageUnblurStore.setState({ unblurredKeys: new Set() });
  useImageHashStore.setState({ hashingEnabled: false, entries: new Map() });
});

describe("ResMediaGallery", () => {
  it("サムネイルとインライン画像のミドルクリックは同じURLを開く", () => {
    const url = "https://example.com/photo.png";
    const onUrlClick = vi.fn();
    render(
      <ResMediaGallery
        urls={[url]}
        onUrlClick={onUrlClick}
        onToggleImage={() => {}}
        expandedImageUrls={new Set([url])}
      />,
    );
    fireEvent(screen.getByRole("link"), new MouseEvent("auxclick", { bubbles: true, button: 1 }));
    fireEvent(
      screen.getByRole("button", { name: "画像を折りたたむ" }),
      new MouseEvent("auxclick", { bubbles: true, button: 1 }),
    );
    expect(onUrlClick).toHaveBeenCalledTimes(2);
    expect(onUrlClick).toHaveBeenCalledWith(url, [url], 1);
  });

  it("複数画像があっても一括保存操作はギャラリーに表示しない", () => {
    render(
      <ResMediaGallery
        urls={["https://example.com/photo.png", "https://example.com/photo-2.png"]}
        onUrlClick={() => {}}
      />,
    );
    expect(screen.queryByRole("button", { name: "レスの画像をすべて保存" })).toBeNull();
  });

  it("画像がないレスには保存ボタンを出さない", () => {
    render(<ResMediaGallery urls={["https://example.com/video.mp4"]} onUrlClick={() => {}} />);
    expect(screen.queryByRole("button", { name: "レスの画像をすべて保存" })).toBeNull();
  });
  it("手動取得ではサムネイルをクリックするまで画像を取得しない", () => {
    manualImageLoadingMock.value = true;
    const imageUrl = "https://images.example.com/photo.jpg";
    const onUrlClick = vi.fn();
    render(<ResMediaGallery urls={[imageUrl]} onUrlClick={onUrlClick} />);

    const placeholder = screen.getByRole("button", { name: "画像を読み込む" });
    expect(screen.queryByRole("img", { name: imageUrl })).toBeNull();
    fireEvent.click(placeholder);

    const image = screen.getByRole("img", { name: imageUrl });
    expect(image).toHaveAttribute("src", imageUrl);
    // 読み込み中は「画像を取得中」の表示がリンク名に加わるため、読み込み完了を通知してから操作する。
    fireEvent.load(image);
    expect(onUrlClick).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("link", { name: imageUrl }));
    expect(onUrlClick).toHaveBeenCalledWith(imageUrl, [imageUrl], 0, undefined, [imageUrl]);
  });

  it("未取得の画像にはぼかし表示を付けず、取得後にぼかす", () => {
    manualImageLoadingMock.value = true;
    const imageUrl = "https://example.com/blurred-image.jpg";
    render(<ResMediaGallery urls={[imageUrl]} onUrlClick={() => {}} isBlurred />);

    const placeholder = screen.getByRole("button", { name: "画像を読み込む" });
    expect(placeholder).not.toHaveClass("res__thumb--blurred");
    expect(requestMediaImageDownloadMock).not.toHaveBeenCalled();
    fireEvent.click(placeholder);
    expect(screen.getByRole("link")).toHaveClass("res__thumb--blurred");
  });

  it("自動取得の確認待ちはぼかしや画像NGの判定中として表示しない", () => {
    const imageUrl = "https://example.com/checking-image.jpg";
    requestMediaImageDownloadMock.mockResolvedValue(undefined);
    useImageHashStore.setState({ hashingEnabled: true });
    render(<ResMediaGallery urls={[imageUrl]} onUrlClick={() => {}} isBlurred />);

    const thumb = screen.getByRole("link");
    expect(thumb).not.toHaveClass("res__thumb--blurred");
    expect(thumb).not.toHaveClass("res__thumb--hash-pending");
  });

  it("別のギャラリーでも取得済み状態を共有する", async () => {
    manualImageLoadingMock.value = true;
    const imageUrl = "https://images.example.com/shared-photo.jpg";
    const { container } = render(
      <>
        <ResMediaGallery urls={[imageUrl]} onUrlClick={() => {}} />
        <ResMediaGallery urls={[imageUrl]} onUrlClick={() => {}} />
      </>,
    );

    const placeholders = screen.getAllByRole("button", { name: "画像を読み込む" });
    expect(placeholders).toHaveLength(2);
    fireEvent.click(placeholders[0]);

    await waitFor(() => {
      expect(container.querySelectorAll(`img[alt="${imageUrl}"]`)).toHaveLength(2);
    });
    fireEvent.load(container.querySelector("img") as HTMLImageElement);
    expect(useMediaImageStore.getState().images.get(imageUrl)?.status).toBe("loaded");
  });

  it("取得済み画像の右クリックで破棄し、クリックで再取得する", async () => {
    manualImageLoadingMock.value = true;
    const imageUrl = "https://images.example.com/removable-photo.jpg";
    const { container } = render(
      <>
        <ResMediaGallery urls={[imageUrl]} onUrlClick={() => {}} />
        <ResMediaGallery urls={[imageUrl]} onUrlClick={() => {}} />
      </>,
    );

    fireEvent.click(screen.getAllByRole("button", { name: "画像を読み込む" })[0]);
    const images = await waitFor(() => {
      const loadedImages = container.querySelectorAll("img");
      expect(loadedImages).toHaveLength(2);
      return loadedImages;
    });
    fireEvent.load(images[0]);
    fireEvent.contextMenu(screen.getAllByRole("link", { name: imageUrl })[0]);

    fireEvent.click(await screen.findByRole("menuitem", { name: "画像を破棄" }));

    expect(useMediaImageStore.getState().images.get(imageUrl)?.status).toBe("discarded");
    expect(screen.getAllByRole("button", { name: "削除されました" })).toHaveLength(2);
    expect(container.querySelectorAll("img")).toHaveLength(0);

    fireEvent.click(screen.getAllByRole("button", { name: "削除されました" })[0]);
    await waitFor(() => expect(container.querySelectorAll("img")).toHaveLength(2));
    expect(useMediaImageStore.getState().images.get(imageUrl)?.status).toBe("requested");
  });

  it("ほかの機能が登録した項目を、読み込み済み画像の右クリックメニューに出す", async () => {
    const onSelect = vi.fn();
    const provider = vi.fn(() => [{ id: "extra", label: "追加の項目", onSelect }]);
    const remove = addImageMenuProvider(provider);
    try {
      const imageUrl = "https://images.example.com/menu-photo.jpg";
      render(<ResMediaGallery urls={[imageUrl]} onUrlClick={() => {}} />);
      const image = screen.getByRole("img", { name: imageUrl });
      fireEvent.load(image);
      fireEvent.contextMenu(screen.getByRole("link", { name: imageUrl }));

      fireEvent.click(await screen.findByRole("menuitem", { name: "追加の項目" }));
      expect(onSelect).toHaveBeenCalled();
      expect(provider).toHaveBeenCalledWith(
        expect.objectContaining({ imageKey: imageUrl, image, targetWindow: window }),
      );
    } finally {
      remove();
    }
  });

  it("読み込み済み画像の右クリックメニューは、画像操作をまとめて破棄を末尾に並べる", async () => {
    const imageUrl = "https://images.example.com/ordered-photo.jpg";
    render(<ResMediaGallery urls={[imageUrl]} onUrlClick={() => {}} onToggleImage={() => {}} />);
    fireEvent.load(screen.getByRole("img", { name: imageUrl }));

    fireEvent.contextMenu(screen.getByRole("link", { name: imageUrl }));

    expect((await screen.findAllByRole("menuitem")).map((item) => item.textContent)).toEqual([
      "新しいタブで開く (I)",
      "新しいウィンドウで開く (W)",
      "URLをコピー (E)",
      "追跡情報を除いてURLをコピー",
      "画像URLを開く",
      "ビューアで開く",
      "画像をコピー (C)",
      "画像を保存 (V)",
      "画像を破棄",
    ]);
  });

  it("画像をコピーを選ぶと、本文のURLを元画像としてコピーに渡す", async () => {
    copyMediaImageMock.mockReset();
    copyMediaImageMock.mockResolvedValue(undefined);
    const imageUrl = "https://images.example.com/copy-photo.jpg";
    render(<ResMediaGallery urls={[imageUrl]} onUrlClick={() => {}} />);
    fireEvent.load(screen.getByRole("img", { name: imageUrl }));
    fireEvent.contextMenu(screen.getByRole("link", { name: imageUrl }));

    fireEvent.click(await screen.findByRole("menuitem", { name: "画像をコピー" }));

    expect(copyMediaImageMock).toHaveBeenCalledWith(imageUrl);
  });

  it("YouTube サムネイルをクリックするとレス内 iframe を開く", () => {
    const onUrlClick = vi.fn();
    render(<ResMediaGallery urls={["https://youtu.be/TestVideo01"]} onUrlClick={onUrlClick} />);

    fireEvent.click(screen.getByRole("button", { name: "YouTube を展開する" }));

    const frame = screen.getByTitle("YouTube 動画プレーヤー");
    expect(frame).toBeInTheDocument();
    expect(frame).toHaveAttribute("src", expect.stringContaining("youtube.com/embed/TestVideo01"));
    expect(onUrlClick).not.toHaveBeenCalled();
  });

  it("展開中の動画だけを選択状態にし、切り替えや閉じる操作に追従する", () => {
    render(
      <ResMediaGallery
        urls={["https://example.com/video.mp4", "https://youtu.be/TestVideo01"]}
        onUrlClick={() => {}}
      />,
    );
    const native = screen.getByRole("button", { name: "Video を展開する" });
    const youtube = screen.getByRole("button", { name: "YouTube を展開する" });
    expect(native).toHaveAttribute("aria-pressed", "false");
    expect(youtube).toHaveAttribute("aria-pressed", "false");

    fireEvent.click(native);
    expect(native).toHaveAttribute("aria-pressed", "true");
    expect(youtube).toHaveAttribute("aria-pressed", "false");

    fireEvent.click(youtube);
    expect(native).toHaveAttribute("aria-pressed", "false");
    expect(youtube).toHaveAttribute("aria-pressed", "true");

    fireEvent.click(screen.getByRole("button", { name: "閉じる" }));
    expect(youtube).toHaveAttribute("aria-pressed", "false");
  });

  it("直リンク動画をクリックするとレス内 video を開閉する", () => {
    const rawUrl =
      "https://video.twimg.com/amplify_video/0000000000000000000/vid/avc1/1280x720/test-video.mp4?tag=14";
    const { container } = render(<ResMediaGallery urls={[rawUrl]} onUrlClick={() => {}} />);

    fireEvent.click(screen.getByRole("button", { name: "Twitter Video を展開する" }));

    const player = container.querySelector(".res__media-embed-player") as HTMLVideoElement;
    expect(player).toBeInTheDocument();
    expect(player).toHaveAttribute("src", rawUrl);
    expect(container.querySelector(".res__thumb-video-preview")).toHaveAttribute("preload", "none");

    fireEvent.click(container.querySelector(".res__media-embed-close") as HTMLButtonElement);
    expect(container.querySelector(".res__media-embed-player")).toBeNull();
  });

  it("ImgurのMP4直リンクを画像ではなく動画として再生する", () => {
    const rawUrl = "https://i.imgur.com/TestImgurVideo.mp4";
    const { container } = render(<ResMediaGallery urls={[rawUrl]} onUrlClick={() => {}} />);

    fireEvent.click(screen.getByRole("button", { name: "Video を展開する" }));

    expect(container.querySelector(".res__media-embed-player")).toHaveAttribute("src", rawUrl);
  });

  it("拡張子のないImgur共有URLはAPIのMP4情報を使って動画として再生する", async () => {
    const rawUrl = "https://imgur.com/TestImgurVideo";
    const resolve = vi
      .spyOn(imgurVideoResolver, "resolve")
      .mockResolvedValue("https://i.imgur.com/TestImgurVideo.mp4");

    try {
      const { container } = render(<ResMediaGallery urls={[rawUrl]} onUrlClick={() => {}} />);

      expect(resolve).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole("link", { name: rawUrl }));
      await screen.findByRole("button", { name: "Video を閉じる" });

      expect(container.querySelector(".res__media-embed-player")).toHaveAttribute(
        "src",
        "https://i.imgur.com/TestImgurVideo.mp4",
      );
      expect(resolve).toHaveBeenCalledWith(rawUrl);
    } finally {
      resolve.mockRestore();
    }
  });

  it("Twitter/X投稿URLをクリックするとFxTwitterの投稿とメディアをレス内へ表示する", async () => {
    const rawUrl = "https://x.com/example/status/1234567890123456789";
    const resolve = vi.spyOn(twitterPostResolver, "resolve").mockResolvedValue({
      id: "1234567890123456789",
      url: rawUrl,
      text: "投稿本文 https://example.com/post-link. https://example.com/second",
      lang: "en",
      translation: null,
      createdTimestamp: 0,
      source: "Twitter Web App",
      author: {
        name: "表示名",
        screenName: "example",
        avatarUrl: null,
        verificationBadge: {
          color: "gold",
          type: "organization",
        },
      },
      metrics: {
        replies: 412,
        reposts: 3300,
        quotes: 17,
        likes: 38600,
        views: 11800000,
        bookmarks: 205,
      },
      media: [
        {
          type: "image",
          url: "https://pbs.twimg.com/media/photo.jpg",
          altText: "写真の説明",
        },
        {
          type: "image",
          url: "https://pbs.twimg.com/media/second-photo.jpg",
          altText: "二枚目の写真",
        },
      ],
    });
    const translate = vi.spyOn(twitterPostResolver, "translate").mockResolvedValue({
      text: "日本語の投稿本文",
      sourceLang: "en",
      targetLang: "ja",
    });

    try {
      const onUrlClick = vi.fn();
      const { container } = render(<ResMediaGallery urls={[rawUrl]} onUrlClick={onUrlClick} />);

      const postButton = screen.getByRole("button", { name: "FxTwitter を展開する" });
      expect(postButton).toHaveClass("res__thumb--post");
      expect(postButton.querySelector(".res__thumb-play")).toBeNull();
      expect(screen.getByText("投稿を表示")).toBeInTheDocument();

      fireEvent.click(postButton);

      await waitFor(() => expect(screen.getByText(/投稿本文/)).toBeInTheDocument());
      expect(container.querySelector(".res__twitter-post")).toBeInTheDocument();
      expect(screen.getByRole("link", { name: "https://example.com/post-link" })).toHaveAttribute(
        "href",
        "https://example.com/post-link",
      );
      expect(screen.getByRole("link", { name: "https://example.com/second" })).toHaveAttribute(
        "target",
        "_blank",
      );
      const translationButton = screen.getByRole("button", { name: "日本語訳を表示" });
      expect(translationButton.nextElementSibling).toHaveClass("res__twitter-post-external");
      fireEvent.click(translationButton);
      await waitFor(() => expect(screen.getByText("日本語の投稿本文")).toBeInTheDocument());
      expect(translate).toHaveBeenCalledWith(rawUrl, "ja");
      fireEvent.click(screen.getByRole("button", { name: "原文を表示" }));
      expect(screen.getByText(/投稿本文/)).toBeInTheDocument();
      expect(screen.getByLabelText("金色の認証バッジ")).toBeInTheDocument();
      expect(screen.getByLabelText("返信 412件")).toHaveTextContent("412");
      expect(screen.getByLabelText("リポスト 3,300件")).toHaveTextContent("3.3K");
      expect(screen.getByLabelText("引用 17件")).toBeInTheDocument();
      expect(screen.getByLabelText("いいね 38,600件")).toHaveTextContent("38.6K");
      expect(screen.getByLabelText("閲覧 11,800,000件")).toHaveTextContent("11.8M");
      expect(screen.getByLabelText("ブックマーク 205件")).toBeInTheDocument();
      expect(screen.getByText("Twitter Web App")).toBeInTheDocument();
      expect(container.querySelector("time")).toHaveAttribute(
        "datetime",
        "1970-01-01T00:00:00.000Z",
      );
      expect(screen.getByRole("link", { name: "Xで投稿を開く" })).toHaveAttribute("href", rawUrl);
      expect(resolve).toHaveBeenCalledWith(rawUrl);

      fireEvent.click(screen.getByRole("link", { name: "写真の説明" }));
      expect(onUrlClick).toHaveBeenCalledWith(
        "https://pbs.twimg.com/media/photo.jpg",
        ["https://pbs.twimg.com/media/photo.jpg", "https://pbs.twimg.com/media/second-photo.jpg"],
        0,
        undefined,
        ["https://pbs.twimg.com/media/photo.jpg", "https://pbs.twimg.com/media/second-photo.jpg"],
      );
    } finally {
      resolve.mockRestore();
      translate.mockRestore();
    }
  });

  it("FxTwitter取得失敗時は元の投稿URLを開くリンクを表示する", async () => {
    const rawUrl = "https://twitter.com/example/status/1234567890123456789";
    const resolve = vi.spyOn(twitterPostResolver, "resolve").mockResolvedValue(null);

    try {
      render(<ResMediaGallery urls={[rawUrl]} onUrlClick={() => {}} />);

      fireEvent.click(screen.getByRole("button", { name: "FxTwitter を展開する" }));

      await waitFor(() =>
        expect(screen.getByText("FxTwitterから投稿を取得できませんでした")).toBeInTheDocument(),
      );
      expect(screen.getByRole("link", { name: "元の投稿を開く" })).toHaveAttribute("href", rawUrl);
      expect(resolve).toHaveBeenCalledWith(rawUrl);
    } finally {
      resolve.mockRestore();
    }
  });

  it("popup 用 middle click では mousedown 時点で1回だけ新規タブ扱いにする", () => {
    const rawUrl =
      "https://video.twimg.com/amplify_video/0000000000000000000/vid/avc1/1280x720/test-video.mp4?tag=14";
    const onUrlClick = vi.fn();
    const onMiddleClickStart = vi.fn();

    render(
      <ResMediaGallery
        urls={[rawUrl]}
        onUrlClick={onUrlClick}
        onMiddleClickStart={onMiddleClickStart}
        openOnMiddleMouseDown
      />,
    );

    const thumbButton = screen.getByRole("button", {
      name: "Twitter Video を展開する",
    });
    fireEvent.mouseDown(thumbButton, { button: 1 });
    fireEvent(
      thumbButton,
      new MouseEvent("auxclick", {
        button: 1,
        bubbles: true,
        cancelable: true,
      }),
    );

    expect(onUrlClick).toHaveBeenCalledTimes(1);
    expect(onUrlClick).toHaveBeenCalledWith(rawUrl, undefined, 1);
    expect(onMiddleClickStart).toHaveBeenCalledTimes(1);
  });

  it("ぼかし指定時はサムネにぼかしクラスと半径を付ける", () => {
    render(
      <ResMediaGallery
        urls={["https://example.com/image.jpg"]}
        onUrlClick={() => {}}
        isBlurred
        imageBlurRadius={8}
      />,
    );

    const thumb = screen.getByRole("link", {
      name: "https://example.com/image.jpg",
    });

    expect(thumb).toHaveClass("res__thumb--blurred");
    expect(thumb.getAttribute("style")).toContain("--res-thumb-blur-radius: 8px");
  });

  it("ぼかしているサムネの中にだけ、隠れていることを示すアイコンを出す", () => {
    const { rerender } = render(
      <ResMediaGallery urls={["https://example.com/image.jpg"]} onUrlClick={() => {}} isBlurred />,
    );
    const thumb = () => screen.getByRole("link", { name: "https://example.com/image.jpg" });

    expect(thumb().querySelector(".res__thumb-blur-icon svg")).not.toBeNull();

    rerender(<ResMediaGallery urls={["https://example.com/image.jpg"]} onUrlClick={() => {}} />);
    expect(thumb().querySelector(".res__thumb-blur-icon")).toBeNull();
  });

  describe("ぼかしの解除", () => {
    const firstUrl = "https://images.example.com/blurred-1.jpg";
    const secondUrl = "https://images.example.com/blurred-2.jpg";
    const getThumb = (url: string) => screen.getByRole("link", { name: url });

    it("ぼかしていない画像のメニューには出さない", async () => {
      render(<ResMediaGallery urls={[firstUrl]} onUrlClick={() => {}} />);
      fireEvent.contextMenu(getThumb(firstUrl));

      await screen.findByRole("menuitem", { name: "ビューアで開く" });
      expect(screen.queryByRole("menuitem", { name: /ぼかしを/ })).toBeNull();
    });

    it("類似画像NGでは似ていた画像だけをぼかし、理由とまとめて解除の項目もその画像に限る", async () => {
      render(
        <ResMediaGallery
          urls={[firstUrl, secondUrl]}
          onUrlClick={() => {}}
          imageBlurReasons={new Map([[firstUrl, "NGルール: 類似画像"]])}
        />,
      );

      expect(getThumb(firstUrl)).toHaveClass("res__thumb--blurred");
      expect(getThumb(firstUrl)).toHaveAttribute("title", `NGルール: 類似画像\n${firstUrl}`);
      expect(getThumb(secondUrl)).not.toHaveClass("res__thumb--blurred");
      expect(getThumb(secondUrl)).toHaveAttribute("title", secondUrl);

      fireEvent.contextMenu(getThumb(firstUrl));
      await screen.findByRole("menuitem", { name: "画像のぼかしを解除" });
      expect(
        screen.queryByRole("menuitem", { name: "このレスの画像のぼかしをすべて解除" }),
      ).toBeNull();
    });

    it("右クリックした画像だけぼかしを解除し、同じレスのほかの画像はぼかしたままにする", async () => {
      render(<ResMediaGallery urls={[firstUrl, secondUrl]} onUrlClick={() => {}} isBlurred />);
      fireEvent.contextMenu(getThumb(firstUrl));

      fireEvent.click(await screen.findByRole("menuitem", { name: "画像のぼかしを解除" }));

      expect(getThumb(firstUrl)).not.toHaveClass("res__thumb--blurred");
      expect(getThumb(secondUrl)).toHaveClass("res__thumb--blurred");
      // 解除した画像は隠れていないので、アイコンも外す。
      expect(getThumb(firstUrl).querySelector(".res__thumb-blur-icon")).toBeNull();
      expect(getThumb(secondUrl).querySelector(".res__thumb-blur-icon")).not.toBeNull();
    });

    it("解除した画像は類似画像NGの判定待ちでもぼかさない", () => {
      useImageHashStore.setState({ hashingEnabled: true });
      useImageUnblurStore.getState().unblurImages([firstUrl]);
      render(<ResMediaGallery urls={[firstUrl]} onUrlClick={() => {}} />);

      expect(getThumb(firstUrl)).not.toHaveClass("res__thumb--blurred");
    });

    it("同じレスのぼかしている画像をまとめて解除できる", async () => {
      render(<ResMediaGallery urls={[firstUrl, secondUrl]} onUrlClick={() => {}} isBlurred />);
      fireEvent.contextMenu(getThumb(firstUrl));

      fireEvent.click(
        await screen.findByRole("menuitem", { name: "このレスの画像のぼかしをすべて解除" }),
      );

      expect(getThumb(firstUrl)).not.toHaveClass("res__thumb--blurred");
      expect(getThumb(secondUrl)).not.toHaveClass("res__thumb--blurred");
    });

    it("画像が1枚だけなら、まとめて解除の項目は出さない", async () => {
      render(<ResMediaGallery urls={[firstUrl]} onUrlClick={() => {}} isBlurred />);
      fireEvent.contextMenu(getThumb(firstUrl));

      await screen.findByRole("menuitem", { name: "画像のぼかしを解除" });
      expect(
        screen.queryByRole("menuitem", { name: "このレスの画像のぼかしをすべて解除" }),
      ).toBeNull();
    });
  });

  it("同じレスの取得済み画像をまとめて破棄できる", async () => {
    const firstUrl = "https://images.example.com/discard-1.jpg";
    const secondUrl = "https://images.example.com/discard-2.jpg";
    render(<ResMediaGallery urls={[firstUrl, secondUrl]} onUrlClick={() => {}} />);
    for (const image of screen.getAllByRole("img")) fireEvent.load(image);
    fireEvent.contextMenu(screen.getByRole("link", { name: firstUrl }));

    fireEvent.click(
      await screen.findByRole("menuitem", { name: "このレスの取得済み画像をすべて破棄" }),
    );

    expect(useMediaImageStore.getState().images.get(firstUrl)?.status).toBe("discarded");
    expect(useMediaImageStore.getState().images.get(secondUrl)?.status).toBe("discarded");
  });

  it("取得済みの画像が1枚だけなら、まとめて破棄の項目は出さない", async () => {
    const imageUrl = "https://images.example.com/discard-single.jpg";
    render(<ResMediaGallery urls={[imageUrl]} onUrlClick={() => {}} />);
    fireEvent.load(screen.getByRole("img", { name: imageUrl }));
    fireEvent.contextMenu(screen.getByRole("link", { name: imageUrl }));

    await screen.findByRole("menuitem", { name: "画像を破棄" });
    expect(
      screen.queryByRole("menuitem", { name: "このレスの取得済み画像をすべて破棄" }),
    ).toBeNull();
  });

  describe("類似画像NGの判定待ち", () => {
    const imageUrl = "https://example.com/image.jpg";
    const getThumb = () => screen.getByRole("link", { name: imageUrl });

    it("ルールがないときは伏せない", () => {
      render(<ResMediaGallery urls={[imageUrl]} onUrlClick={() => {}} />);
      expect(getThumb()).not.toHaveClass("res__thumb--blurred");
      expect(getThumb()).not.toHaveClass("res__thumb--hash-pending");
    });

    it("ハッシュが出るまでは判定中としてぼかす", () => {
      useImageHashStore.setState({ hashingEnabled: true });
      render(<ResMediaGallery urls={[imageUrl]} onUrlClick={() => {}} imageBlurRadius={6} />);
      expect(getThumb()).toHaveClass("res__thumb--blurred", "res__thumb--hash-pending");
      expect(getThumb().getAttribute("style")).toContain("--res-thumb-blur-radius: 6px");
    });

    it("ハッシュが出たら、または計算に失敗したら伏せるのをやめる", () => {
      useImageHashStore.setState({
        hashingEnabled: true,
        entries: new Map([[imageUrl, { status: "ready", hash: "0123456789abcdef" }]]),
      });
      render(<ResMediaGallery urls={[imageUrl]} onUrlClick={() => {}} />);
      expect(getThumb()).not.toHaveClass("res__thumb--blurred");

      cleanup();
      useImageHashStore.setState({ entries: new Map([[imageUrl, { status: "error" }]]) });
      render(<ResMediaGallery urls={[imageUrl]} onUrlClick={() => {}} />);
      expect(getThumb()).not.toHaveClass("res__thumb--blurred");
    });

    it("NGでぼかすレスは、ハッシュが出たあともぼかしたままにする", () => {
      useImageHashStore.setState({
        hashingEnabled: true,
        entries: new Map([[imageUrl, { status: "ready", hash: "0123456789abcdef" }]]),
      });
      render(<ResMediaGallery urls={[imageUrl]} onUrlClick={() => {}} isBlurred />);
      expect(getThumb()).toHaveClass("res__thumb--blurred");
      expect(getThumb()).not.toHaveClass("res__thumb--hash-pending");
    });

    it("画像の読み込み完了でハッシュ計算を依頼する", () => {
      const requestHash = vi.fn();
      useImageHashStore.setState({ hashingEnabled: true, requestHash });
      render(<ResMediaGallery urls={[imageUrl]} onUrlClick={() => {}} />);
      const image = screen.getByRole("img", { name: imageUrl });
      fireEvent.load(image);
      expect(requestHash).toHaveBeenCalledWith(imageUrl, image);
    });

    it("画像を表示できなかったら判定待ちを終える", () => {
      const markImageUnavailable = vi.fn();
      useImageHashStore.setState({ hashingEnabled: true, markImageUnavailable });
      render(<ResMediaGallery urls={[imageUrl]} onUrlClick={() => {}} />);
      fireEvent.error(screen.getByRole("img", { name: imageUrl }));
      expect(markImageUnavailable).toHaveBeenCalledWith(imageUrl);
    });

    it("ルールが後から有効になったら、表示中の画像の計算を依頼する", () => {
      const requestHash = vi.fn();
      useImageHashStore.setState({ requestHash });
      render(<ResMediaGallery urls={[imageUrl]} onUrlClick={() => {}} />);
      expect(requestHash).not.toHaveBeenCalled();
      act(() => useImageHashStore.setState({ hashingEnabled: true }));
      expect(requestHash).toHaveBeenCalledWith(
        imageUrl,
        screen.getByRole("img", { name: imageUrl }),
      );
    });
  });
});
