import "@testing-library/jest-dom/vitest";

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import type { CommentCandidate } from "../domain/comment-types";
import {
  COMMENT_OVERLAY_IMAGE_BOTTOM_PADDING,
  COMMENT_OVERLAY_IMAGE_HEIGHT,
  COMMENT_OVERLAY_IMAGE_LOAD_TIMEOUT_MILLISECONDS,
  COMMENT_OVERLAY_IMAGE_TRAVEL_SECONDS,
  OverlayImageLane,
} from "./OverlayImageLane";

// 変更理由: 既定値を安全側（外部リンク確認・画像の手動取得）へ変えたため、
// リンクや画像の直接表示を前提にした本テストでは両設定を明示的にoffにする。
vi.mock("src/service-container/index", () => ({
  container: {
    config: {
      get: (key: string) =>
        key === "confirm_external_links" || key === "manual_image_loading" ? "off" : null,
      set: () => {},
      ready: (callback: () => void) => callback(),
    },
    message: { on: () => {}, off: () => {} },
  },
}));

describe("OverlayImageLane", () => {
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("シークしても先頭の画像を保ち、移動前に待機していた画像は流さない", () => {
    const first: CommentCandidate = {
      responseNumber: 1,
      text: "先頭",
      author: "名無し",
      imageUrls: ["https://example.com/first.png"],
    };
    const pending: CommentCandidate = {
      responseNumber: 2,
      text: "待機",
      author: "名無し",
      imageUrls: ["https://example.com/pending.png"],
    };
    const props = { stageWidth: 800, imageScale: 1, imageOpacity: 1, playing: true };
    const { rerender } = render(<OverlayImageLane {...props} comments={[first, pending]} />);
    const flowing = screen.getByTestId("comment-overlay-image");
    Object.defineProperties(flowing, {
      naturalWidth: { configurable: true, value: 640 },
      naturalHeight: { configurable: true, value: 480 },
    });
    fireEvent.load(flowing);
    expect(flowing).toBeVisible();
    const burst = Array.from({ length: 70 }, (_, index) => ({
      ...pending,
      responseNumber: index + 100,
      imageUrls: [`https://example.com/burst-${index}.png`],
    }));
    rerender(<OverlayImageLane {...props} comments={[first, pending, ...burst]} />);
    expect(screen.getByTestId("comment-overlay-image")).toBe(flowing);
    rerender(<OverlayImageLane {...props} comments={[]} />);
    expect(screen.getByTestId("comment-overlay-image")).toBe(flowing);
    rerender(<OverlayImageLane {...props} comments={[first]} />);
    fireEvent(flowing, new Event("webkitAnimationEnd", { bubbles: true }));
    expect(screen.queryByTestId("comment-overlay-image")).not.toBeInTheDocument();
    rerender(<OverlayImageLane {...props} comments={[pending]} />);
    expect(screen.getByTestId("comment-overlay-image")).toHaveAttribute(
      "src",
      pending.imageUrls![0],
    );
  });

  it("画像を下部に配置し、右から左へ流れる寸法と速度を設定する", () => {
    const comment: CommentCandidate = {
      responseNumber: 1,
      text: "画像つきコメント",
      author: "名無し",
      imageUrls: ["https://example.test/image.png"],
    };

    render(
      <OverlayImageLane
        comments={[comment]}
        stageWidth={800}
        imageScale={0.3}
        imageOpacity={0.65}
        playing
      />,
    );

    const lane = screen.getByTestId("comment-overlay-image-lane");
    const image = screen.getByTestId("comment-overlay-image");
    expect(lane).toHaveStyle({
      bottom: `${COMMENT_OVERLAY_IMAGE_BOTTOM_PADDING * 0.3}px`,
      height: `${COMMENT_OVERLAY_IMAGE_HEIGHT * 0.3}px`,
    });
    expect(image).toHaveStyle({
      left: "100%",
      width: `${COMMENT_OVERLAY_IMAGE_HEIGHT * 0.3}px`,
      height: `${COMMENT_OVERLAY_IMAGE_HEIGHT * 0.3}px`,
      animationDuration: `${COMMENT_OVERLAY_IMAGE_TRAVEL_SECONDS}s`,
      // 取得完了までは流さず、読み込み中の枠も見せない。
      animationPlayState: "paused",
      visibility: "hidden",
      opacity: "0.65",
    });
    expect(image.style.getPropertyValue("--comment-overlay-image-exit-translate")).toBe(
      `-${800 + COMMENT_OVERLAY_IMAGE_HEIGHT * 0.3}px`,
    );

    Object.defineProperties(image, {
      naturalWidth: { configurable: true, value: 1920 },
      naturalHeight: { configurable: true, value: 1080 },
    });
    fireEvent.load(image);
    expect(image).toHaveStyle({
      width: "160px",
      height: "90px",
      animationPlayState: "running",
      visibility: "visible",
    });
    expect(image.style.getPropertyValue("--comment-overlay-image-exit-translate")).toBe("-960px");
  });

  it("手動取得の設定にかかわらず、実況の画像は自動で取得する", () => {
    render(
      <OverlayImageLane
        comments={[
          {
            responseNumber: 1,
            text: "画像つきコメント",
            author: "名無し",
            imageUrls: ["https://example.test/image.png"],
          },
        ]}
        stageWidth={800}
        imageScale={0.3}
        imageOpacity={0.65}
        playing
      />,
    );

    expect(screen.getByTestId("comment-overlay-image")).toHaveAttribute(
      "data-manual-load",
      "false",
    );
  });

  it("前の画像が流れている間に、同じレスの次の画像を順番に流す", () => {
    vi.useFakeTimers();
    const comment: CommentCandidate = {
      responseNumber: 2,
      text: "複数画像",
      author: "名無し",
      imageUrls: [
        "https://example.test/first.png",
        "https://example.test/second.png",
        "https://example.test/third.png",
        "https://example.test/fourth.png",
      ],
    };

    render(
      <OverlayImageLane
        comments={[comment]}
        stageWidth={800}
        imageScale={0.3}
        imageOpacity={1}
        playing
      />,
    );

    const firstImage = screen.getByTestId("comment-overlay-image");
    expect(firstImage).toHaveAttribute("src", "https://example.test/first.png");
    for (const [index, url] of comment.imageUrls!.entries()) {
      const image = screen.getAllByTestId("comment-overlay-image")[index];
      expect(image).toHaveAttribute("src", url);
      Object.defineProperties(image, {
        naturalWidth: { configurable: true, value: 640 },
        naturalHeight: { configurable: true, value: 480 },
      });
      fireEvent.load(image);
      expect(image).toHaveStyle({ animationPlayState: "running", visibility: "visible" });
      if (index < comment.imageUrls!.length - 1) {
        act(() => {
          vi.advanceTimersByTime(1_000);
        });
        expect(screen.getAllByTestId("comment-overlay-image")).toHaveLength(index + 2);
        expect(firstImage).toBeInTheDocument();
      }
    }
    for (const image of screen.getAllByTestId("comment-overlay-image")) {
      fireEvent(
        image,
        new Event("AnimationEvent" in window ? "animationend" : "webkitAnimationEnd", {
          bubbles: true,
        }),
      );
    }
    expect(screen.queryByTestId("comment-overlay-image")).not.toBeInTheDocument();
  });

  it("取得に失敗した画像は流さず、次の画像へ進む", () => {
    vi.useFakeTimers();
    render(
      <OverlayImageLane
        comments={[
          {
            responseNumber: 5,
            text: "画像",
            author: "名無し",
            imageUrls: ["https://example.test/broken.png", "https://example.test/next.png"],
          },
        ]}
        stageWidth={800}
        imageScale={0.3}
        imageOpacity={1}
        playing
      />,
    );

    fireEvent.error(screen.getByTestId("comment-overlay-image"));
    act(() => {
      vi.advanceTimersByTime(0);
    });
    expect(screen.getByTestId("comment-overlay-image")).toHaveAttribute(
      "src",
      "https://example.test/next.png",
    );
  });

  it("待ち行列が上限を超えても再生中の画像を消さない", () => {
    const comment: CommentCandidate = {
      responseNumber: 7,
      text: "画像",
      author: "名無し",
      imageUrls: ["https://example.test/current.png"],
    };
    const { rerender } = render(
      <OverlayImageLane
        comments={[comment]}
        stageWidth={800}
        imageScale={0.3}
        imageOpacity={1}
        playing
      />,
    );
    const image = screen.getByTestId("comment-overlay-image");
    const additional: CommentCandidate = {
      ...comment,
      responseNumber: 8,
      imageUrls: Array.from({ length: 64 }, (_, index) => `https://example.test/${index}.png`),
    };
    rerender(
      <OverlayImageLane
        comments={[comment, additional]}
        stageWidth={800}
        imageScale={0.3}
        imageOpacity={1}
        playing
      />,
    );
    expect(screen.getByTestId("comment-overlay-image")).toBe(image);
    expect(image).toHaveAttribute("src", "https://example.test/current.png");
  });

  it("取得が終わらない画像は一定時間後に飛ばし、レーンを止めない", () => {
    vi.useFakeTimers();
    render(
      <OverlayImageLane
        comments={[
          {
            responseNumber: 6,
            text: "画像",
            author: "名無し",
            imageUrls: ["https://example.test/slow.png", "https://example.test/next.png"],
          },
        ]}
        stageWidth={800}
        imageScale={0.3}
        imageOpacity={1}
        playing
      />,
    );

    act(() => {
      vi.advanceTimersByTime(COMMENT_OVERLAY_IMAGE_LOAD_TIMEOUT_MILLISECONDS);
    });
    act(() => {
      vi.advanceTimersByTime(0);
    });
    expect(screen.getByTestId("comment-overlay-image")).toHaveAttribute(
      "src",
      "https://example.test/next.png",
    );
  });

  it("一時停止中は次の画像を開始せず、再開後に順番に流す", () => {
    vi.useFakeTimers();
    const comments: CommentCandidate[] = [
      {
        responseNumber: 9,
        text: "画像",
        author: "名無し",
        imageUrls: ["https://example.test/a.png", "https://example.test/b.png"],
      },
    ];
    const { rerender } = render(
      <OverlayImageLane
        comments={comments}
        stageWidth={800}
        imageScale={0.3}
        imageOpacity={1}
        playing
      />,
    );
    const image = screen.getByTestId("comment-overlay-image");
    Object.defineProperties(image, { naturalWidth: { value: 100 }, naturalHeight: { value: 100 } });
    fireEvent.load(image);
    rerender(
      <OverlayImageLane
        comments={comments}
        stageWidth={800}
        imageScale={0.3}
        imageOpacity={1}
        playing={false}
      />,
    );
    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    expect(screen.getAllByTestId("comment-overlay-image")).toHaveLength(1);
    expect(image).toHaveStyle({ animationPlayState: "paused" });
    rerender(
      <OverlayImageLane
        comments={comments}
        stageWidth={800}
        imageScale={0.3}
        imageOpacity={1}
        playing
      />,
    );
    act(() => {
      vi.advanceTimersByTime(1_000);
    });
    expect(screen.getAllByTestId("comment-overlay-image")).toHaveLength(2);
  });

  it("前の画像が十分に進んだ後に到着した画像は追加の間隔を待たない", () => {
    vi.useFakeTimers();
    const first: CommentCandidate = {
      responseNumber: 10,
      text: "画像",
      author: "名無し",
      imageUrls: ["https://example.test/a.png"],
    };
    const { rerender } = render(
      <OverlayImageLane
        comments={[first]}
        stageWidth={800}
        imageScale={0.3}
        imageOpacity={1}
        playing
      />,
    );
    const image = screen.getByTestId("comment-overlay-image");
    Object.defineProperties(image, { naturalWidth: { value: 100 }, naturalHeight: { value: 100 } });
    fireEvent.load(image);
    act(() => {
      vi.advanceTimersByTime(2_000);
    });
    rerender(
      <OverlayImageLane
        comments={[
          first,
          { ...first, responseNumber: 11, imageUrls: ["https://example.test/b.png"] },
        ]}
        stageWidth={800}
        imageScale={0.3}
        imageOpacity={1}
        playing
      />,
    );
    act(() => {
      vi.advanceTimersByTime(0);
    });
    expect(screen.getAllByTestId("comment-overlay-image")).toHaveLength(2);
  });

  it("AA画像を空白と改行を含む代替テキスト付きで読み込み、失敗時に本文へ戻す", () => {
    const comment: CommentCandidate = {
      responseNumber: 4,
      text: "　／￣￣＼\n　|　猫　|\n　＼＿＿／",
      author: "名無し",
      isAA: true,
      asciiArtImageUrl: "data:image/svg+xml;charset=utf-8,%3Csvg%2F%3E",
    };

    render(
      <OverlayImageLane
        comments={[comment]}
        stageWidth={800}
        imageScale={0.3}
        imageOpacity={1}
        playing
      />,
    );

    const image = screen.getByTestId("comment-overlay-aa-image");
    expect(image).toHaveAttribute("alt", comment.text);
    fireEvent.error(image);
    expect(screen.getByTestId("comment-overlay-aa-fallback")).toHaveTextContent("猫");
  });

  it("表示領域の変更に合わせて画像サイズ・距離・速度をスケールする", () => {
    const comment: CommentCandidate = {
      responseNumber: 3,
      text: "画像",
      author: "名無し",
      imageUrls: ["https://example.test/image.png"],
    };

    const { rerender } = render(
      <OverlayImageLane
        comments={[comment]}
        stageWidth={800}
        imageScale={0.3}
        imageOpacity={1}
        playing
      />,
    );
    rerender(
      <OverlayImageLane
        comments={[comment]}
        stageWidth={400}
        imageScale={0.2}
        imageOpacity={0.65}
        playing={false}
      />,
    );

    const image = screen.getByTestId("comment-overlay-image");
    expect(screen.getByTestId("comment-overlay-image-lane")).toHaveStyle({ height: "60px" });
    expect(image).toHaveStyle({
      width: "60px",
      height: "60px",
      animationDuration: `${COMMENT_OVERLAY_IMAGE_TRAVEL_SECONDS}s`,
      animationPlayState: "paused",
      opacity: "0.65",
    });
    expect(image.style.getPropertyValue("--comment-overlay-image-exit-translate")).toBe("-460px");
  });
});

// 画像取得の依存から拡張 API を初期化しないよう、画面テストでは通信境界を差し替える。
vi.mock("src/app/platform", () => ({ platform: { http: { fetch: vi.fn() } } }));

// このテストはレーンの配置と切替を対象とし、画像取得の事前確認は別のテストで検証する。
vi.mock("src/features/media/ui/ExternalImage", () => ({
  ExternalImage: ({
    manualLoad,
    ...props
  }: import("react").ComponentProps<"img"> & { manualLoad?: boolean }) => (
    <img {...props} data-manual-load={String(manualLoad)} />
  ),
}));
