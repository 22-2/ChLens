import "@testing-library/jest-dom/vitest";

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import type { CommentCandidate } from "../domain/comment-types";
import {
  calculateCommentLaneHeight,
  calculateOverlayDisplayScale,
  COMMENT_OVERLAY_FONT_SIZE,
  estimateCommentWidth,
  normalizeCommentOverlayText,
  OverlayStage,
} from "./OverlayStage";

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

const comment: CommentCandidate = {
  responseNumber: 1,
  text: "テストコメント",
  author: "名無し",
};

describe("OverlayStage", () => {
  let scheduledFrame: FrameRequestCallback | null;

  beforeEach(() => {
    scheduledFrame = null;
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      scheduledFrame = callback;
      return 1;
    });
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("文字サイズに合わせてlane高を計算する", () => {
    expect(calculateCommentLaneHeight(30)).toBe(40);
    expect(calculateCommentLaneHeight(48)).toBe(62);
  });

  it("改行を空白へ変換して一行表示にする", () => {
    expect(normalizeCommentOverlayText("一行\n二行\r\n三行")).toBe("一行 二行 三行");
  });

  it("シークで入力を入れ替えても表示中のDOMを保ち、同じレスを重ねない", () => {
    const { rerender } = render(
      <OverlayStage comments={[comment]} collisionMode="adaptive" playing />,
    );
    act(() => scheduledFrame?.(0));
    const flowing = screen.getByText(comment.text);
    rerender(<OverlayStage comments={[]} collisionMode="adaptive" playing />);
    expect(screen.getByText(comment.text)).toBe(flowing);
    rerender(<OverlayStage comments={[comment]} collisionMode="adaptive" playing />);
    act(() => scheduledFrame?.(100));
    expect(screen.getAllByText(comment.text)).toHaveLength(1);
    expect(screen.getByText(comment.text)).toBe(flowing);
  });

  it("描画前にシークを繰り返しても同じレスを重ねない", () => {
    const { rerender } = render(
      <OverlayStage comments={[comment]} collisionMode="adaptive" playing />,
    );
    rerender(<OverlayStage comments={[]} collisionMode="adaptive" playing />);
    rerender(<OverlayStage comments={[comment]} collisionMode="adaptive" playing />);
    rerender(<OverlayStage comments={[]} collisionMode="adaptive" playing />);
    rerender(<OverlayStage comments={[comment]} collisionMode="adaptive" playing />);
    act(() => scheduledFrame?.(0));
    expect(screen.getAllByText(comment.text)).toHaveLength(1);
  });

  it("一行化後の全体幅でコメント速度を見積もる", () => {
    expect(estimateCommentWidth({ ...comment, text: "123\n456" }, 10)).toBeCloseTo(76.5);
  });

  it("画像の幅をテキストコメントの速度と衝突計算へ含めない", () => {
    expect(
      estimateCommentWidth(
        { ...comment, text: "画像付きレス", imageUrls: ["https://example.test/image.png"] },
        25,
      ),
    ).toBe(6 * 25 * 0.95 + 25);
  });

  it("基準サイズに対する短い側の比率で表示倍率を計算する", () => {
    expect(calculateOverlayDisplayScale(1_800, 240, 900, 160)).toBe(1.5);
    expect(calculateOverlayDisplayScale(450, 160, 900, 160)).toBe(0.5);
  });

  it("上部paddingをレーン位置へ反映する", () => {
    render(
      <OverlayStage
        comments={[comment]}
        stageWidth={600}
        stageHeight={120}
        topPadding={40}
        durationSeconds={6}
        playing
      />,
    );

    act(() => {
      scheduledFrame?.(0);
    });

    expect(screen.getByText("テストコメント")).toHaveStyle({ top: "40px" });
  });

  it("初回frameでqueueしたコメントを表示する", () => {
    render(
      <OverlayStage
        comments={[comment]}
        stageWidth={600}
        stageHeight={32}
        laneHeight={32}
        playing
      />,
    );

    expect(screen.getByTestId("comment-overlay-stage")).toHaveAttribute("data-active-count", "0");

    act(() => {
      scheduledFrame?.(0);
    });

    expect(screen.getByText("テストコメント")).toBeVisible();
    expect(screen.getByTestId("comment-overlay-stage")).toHaveAttribute("data-active-count", "1");
  });

  it("画像を下部レーンへ分離し、自分のレス状態はテキストに残す", () => {
    render(
      <OverlayStage
        comments={[
          {
            ...comment,
            text: "画像付きレス",
            imageUrls: ["https://example.com/image.jpg"],
            isOwn: true,
          },
        ]}
        stageWidth={600}
        stageHeight={120}
        laneHeight={32}
        playing
      />,
    );

    act(() => {
      scheduledFrame?.(0);
    });

    const image = screen.getByTestId("comment-overlay-image");
    expect(image).toHaveAttribute("src", "https://example.com/image.jpg");
    expect(image.parentElement).toHaveClass("comment-overlay-image-lane");
    expect(screen.getByText("画像付きレス")).toHaveClass("comment-overlay-stage__comment--own");
  });

  it("停止中は時刻を進めず最後の表示位置を保持する", () => {
    const { rerender } = render(
      <OverlayStage
        comments={[comment]}
        stageWidth={600}
        stageHeight={32}
        laneHeight={32}
        playing
      />,
    );

    act(() => {
      scheduledFrame?.(0);
    });
    const stage = screen.getByTestId("comment-overlay-stage");
    const activeComment = screen.getByText("テストコメント");
    const positionWhilePlaying = activeComment.getAttribute("style");

    rerender(
      <OverlayStage
        comments={[comment]}
        stageWidth={600}
        stageHeight={32}
        laneHeight={32}
        playing={false}
      />,
    );

    expect(stage).toHaveAttribute("data-active-count", "1");
    expect(activeComment).not.toHaveAttribute("style", positionWhilePlaying);
    expect(activeComment.style.animationPlayState).toBe("paused");
  });

  it("親サイズの初回測定が0pxでもfallback幅でコメントを開始する", () => {
    class ResizeObserverStub {
      observe() {}
      disconnect() {}
    }
    vi.stubGlobal("ResizeObserver", ResizeObserverStub);
    render(
      <OverlayStage
        comments={[comment]}
        stageWidth={600}
        stageHeight={120}
        laneHeight={32}
        fitToContainer
        playing
      />,
    );

    act(() => {
      scheduledFrame?.(0);
    });

    expect(screen.getByText("テストコメント").style.left).toBe("600px");
  });

  it("リサイズ時はフォントを拡大し、表示中コメントを現在の進捗から流し続ける", () => {
    let resizeCallback: ResizeObserverCallback | null = null;
    class ResizeObserverStub {
      constructor(callback: ResizeObserverCallback) {
        resizeCallback = callback;
      }
      observe() {}
      disconnect() {}
    }
    vi.stubGlobal("ResizeObserver", ResizeObserverStub);
    render(
      <OverlayStage
        comments={[comment]}
        stageWidth={600}
        stageHeight={120}
        durationSeconds={6}
        fitToContainer
        scaleToContainer
        playing
      />,
    );
    act(() => {
      scheduledFrame?.(0);
      scheduledFrame?.(3_000);
    });

    act(() => {
      resizeCallback?.(
        [{ contentRect: { width: 1_200, height: 240 } } as ResizeObserverEntry],
        {} as ResizeObserver,
      );
    });

    const activeComment = screen.getByText("テストコメント");
    expect(activeComment.style.fontSize).toBe(`${COMMENT_OVERLAY_FONT_SIZE * 2}px`);
    expect(activeComment.style.animationDelay).toBe("-3s");
  });

  it("native実寸の変更ではschedulerを作り直さず進捗を保つ", () => {
    const { rerender } = render(
      <OverlayStage
        comments={[comment]}
        stageWidth={900}
        stageHeight={506}
        containerWidth={900}
        containerHeight={506}
        durationSeconds={6}
        scaleToContainer
        playing
      />,
    );
    act(() => {
      scheduledFrame?.(0);
      scheduledFrame?.(3_000);
    });

    rerender(
      <OverlayStage
        comments={[comment]}
        stageWidth={900}
        stageHeight={506}
        containerWidth={1_800}
        containerHeight={1_012}
        durationSeconds={6}
        scaleToContainer
        playing
      />,
    );

    const activeComment = screen.getByText("テストコメント");
    expect(activeComment.style.fontSize).toBe(`${COMMENT_OVERLAY_FONT_SIZE * 2}px`);
    expect(activeComment.style.animationDelay).toBe("-3s");
    expect(activeComment.style.animationDuration).toBe("6s");
    expect(activeComment.style.left).toBe("1800px");

    rerender(
      <OverlayStage
        comments={[comment]}
        stageWidth={900}
        stageHeight={506}
        containerWidth={900}
        containerHeight={506}
        durationSeconds={6}
        scaleToContainer
        playing
      />,
    );

    const commentAfterSecondResize = screen.getByText("テストコメント");
    expect(commentAfterSecondResize).toBeVisible();
    expect(commentAfterSecondResize.style.animationDelay).toBe("-3s");
    expect(commentAfterSecondResize.style.animationDuration).toBe("6s");
    expect(commentAfterSecondResize.style.left).toBe("900px");
  });

  it("描画領域のpropsが変わっても流れたコメントを最初から流し直さない", () => {
    const { rerender } = render(
      <OverlayStage
        comments={[comment]}
        stageWidth={900}
        stageHeight={506}
        durationSeconds={6}
        playing
      />,
    );
    act(() => {
      scheduledFrame?.(0);
      scheduledFrame?.(3_000);
    });

    rerender(
      <OverlayStage
        comments={[comment]}
        stageWidth={600}
        stageHeight={400}
        bottomPadding={50}
        durationSeconds={6}
        playing
      />,
    );

    const resizedComment = screen.getByText("テストコメント");
    expect(resizedComment.style.animationDelay).toBe("-3s");
    expect(resizedComment.style.left).toBe("600px");
  });

  it("描画中に余白が変わっても新着コメントを流し続ける", () => {
    const { rerender } = render(
      <OverlayStage
        comments={[comment]}
        stageWidth={900}
        stageHeight={506}
        bottomPadding={0}
        playing
      />,
    );
    act(() => {
      scheduledFrame?.(0);
      scheduledFrame?.(3_000);
    });

    rerender(
      <OverlayStage
        comments={[comment, { ...comment, responseNumber: 2, text: "新着コメント" }]}
        stageWidth={900}
        stageHeight={506}
        bottomPadding={50}
        playing
      />,
    );
    act(() => {
      scheduledFrame?.(3_100);
    });
    expect(screen.getByText("新着コメント")).toBeVisible();
  });

  it("ホバーやフォーカスでは流れ続け、右クリックで停止してメニューを閉じると再開する", () => {
    render(
      <OverlayStage
        comments={[{ ...comment, id: "abc", date: "2026/08/30" }]}
        stageWidth={600}
        stageHeight={32}
        laneHeight={32}
        playing
      />,
    );

    act(() => {
      scheduledFrame?.(0);
    });
    const activeComment = screen.getByText("テストコメント");

    fireEvent.mouseEnter(activeComment);
    fireEvent.focus(activeComment);

    expect(activeComment).toHaveAttribute("data-paused", "false");
    expect(activeComment.style.animationPlayState).toBe("running");
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();

    fireEvent.contextMenu(activeComment);

    expect(activeComment).toHaveAttribute("data-paused", "true");
    expect(activeComment.style.animationPlayState).toBe("paused");
    expect(screen.getByRole("tooltip")).toHaveTextContent("レス1");
    expect(screen.getByRole("tooltip")).toHaveTextContent("ID: abc");

    fireEvent.mouseLeave(activeComment);
    fireEvent.blur(activeComment);

    expect(activeComment).toHaveAttribute("data-paused", "true");

    fireEvent.keyDown(activeComment, { key: "Escape" });

    expect(activeComment).toHaveAttribute("data-paused", "false");
    expect(activeComment.style.animationPlayState).toBe("running");
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
  });

  it("複数スレの同番号レスは選んだコメントだけ止め、メニューからそのレスへ移動できる", () => {
    const first = {
      ...comment,
      text: "最初のスレ",
      sourceThreadUrl: "https://example.com/thread/1",
    };
    const second = {
      ...comment,
      text: "次のスレ",
      sourceThreadUrl: "https://example.com/thread/2",
    };
    const onCommentJump = vi.fn();
    render(
      <OverlayStage
        comments={[first, second]}
        stageWidth={600}
        stageHeight={64}
        laneHeight={32}
        collisionMode="adaptive"
        onCommentJump={onCommentJump}
      />,
    );
    act(() => scheduledFrame?.(0));

    const firstElement = screen.getByText("最初のスレ");
    const secondElement = screen.getByText("次のスレ");
    fireEvent.mouseEnter(secondElement);
    expect(secondElement).toHaveAttribute("data-paused", "false");

    fireEvent.contextMenu(firstElement);
    expect(firstElement).toHaveAttribute("data-paused", "true");

    fireEvent.contextMenu(secondElement);
    expect(secondElement).toHaveAttribute("data-paused", "true");
    expect(secondElement).toHaveAttribute("data-selected", "true");
    expect(firstElement).toHaveAttribute("data-paused", "false");

    fireEvent.mouseLeave(secondElement);
    expect(secondElement).toHaveAttribute("data-paused", "true");
    fireEvent.click(screen.getByRole("menuitem", { name: "このレスへジャンプ" }));
    expect(onCommentJump).toHaveBeenCalledWith(second);
  });

  it("Shift+F10でメニューを開くとジャンプボタンへフォーカスし、クリックで移動できる", () => {
    const target = {
      ...comment,
      responseNumber: 2,
      sourceThreadUrl: "https://example.com/thread/1",
    };
    const onCommentJump = vi.fn();
    render(
      <OverlayStage
        comments={[target]}
        stageWidth={600}
        stageHeight={64}
        laneHeight={32}
        collisionMode="adaptive"
        onCommentJump={onCommentJump}
      />,
    );
    act(() => scheduledFrame?.(0));

    const commentElement = screen.getByRole("group", {
      name: `レス${target.responseNumber}: ${target.text}`,
    });
    commentElement.focus();
    fireEvent.keyDown(commentElement, { key: "F10", shiftKey: true });

    const jumpItem = screen.getByRole("menuitem", { name: "このレスへジャンプ" });
    expect(jumpItem).toHaveFocus();
    expect(jumpItem.tagName).toBe("BUTTON");
    fireEvent.click(jumpItem);

    expect(onCommentJump).toHaveBeenCalledWith(target);
  });

  it("実況コメントをダブルクリックすると、そのコメントの元レスへ移動する", () => {
    const target = {
      ...comment,
      responseNumber: 1,
      text: "ダブルクリック対象",
      sourceThreadUrl: "https://example.com/thread/1",
    };
    const onCommentJump = vi.fn();
    render(
      <OverlayStage
        comments={[target]}
        stageWidth={600}
        stageHeight={64}
        laneHeight={32}
        collisionMode="adaptive"
        onCommentJump={onCommentJump}
      />,
    );
    act(() => scheduledFrame?.(0));

    fireEvent.doubleClick(screen.getByText("ダブルクリック対象"));

    expect(onCommentJump).toHaveBeenCalledWith(target);
  });

  it("元レスを指せないコメントはダブルクリックしても移動要求を出さない", () => {
    const target = {
      ...comment,
      responseNumber: 1,
      text: "移動できない",
      sourceThreadUrl: undefined,
    };
    const onCommentJump = vi.fn();
    render(
      <OverlayStage
        comments={[target]}
        stageWidth={600}
        stageHeight={64}
        laneHeight={32}
        collisionMode="adaptive"
        onCommentJump={onCommentJump}
      />,
    );
    act(() => scheduledFrame?.(0));

    fireEvent.doubleClick(screen.getByText("移動できない"));

    expect(onCommentJump).not.toHaveBeenCalled();
  });

  it("メニュー内の押下では閉じず、表示領域内外の押下で閉じてコメントの停止を解除する", () => {
    render(
      <>
        <button type="button" onPointerDown={(event) => event.stopPropagation()}>
          表示領域の外
        </button>
        <OverlayStage comments={[comment]} />
      </>,
    );
    act(() => scheduledFrame?.(0));
    const activeComment = screen.getByText(comment.text);

    for (const target of [
      screen.getByTestId("comment-overlay-stage"),
      screen.getByRole("button", { name: "表示領域の外" }),
    ]) {
      fireEvent.contextMenu(activeComment);
      expect(activeComment).toHaveAttribute("data-paused", "true");
      fireEvent.pointerDown(screen.getByRole("menuitem", { name: "レスをコピー" }));
      expect(screen.getByRole("menu")).toBeInTheDocument();

      fireEvent.pointerDown(target);
      expect(screen.queryByRole("menu")).not.toBeInTheDocument();
      expect(activeComment).toHaveAttribute("data-paused", "false");
    }
  });

  it("選択中と別のコメントの押下でもメニューを閉じる", () => {
    render(
      <OverlayStage
        comments={[comment, { ...comment, responseNumber: 2, text: "別のコメント" }]}
        collisionMode="adaptive"
      />,
    );
    act(() => scheduledFrame?.(0));
    const activeComment = screen.getByText(comment.text);

    for (const target of [activeComment, screen.getByText("別のコメント")]) {
      fireEvent.contextMenu(activeComment);
      fireEvent.pointerDown(target);
      expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    }
  });

  it("コメントのクリックでメニューを閉じ、既存のクリック処理も実行する", () => {
    const onCommentClick = vi.fn();
    render(<OverlayStage comments={[comment]} onCommentClick={onCommentClick} />);
    act(() => scheduledFrame?.(0));
    const activeComment = screen.getByText(comment.text);
    fireEvent.contextMenu(activeComment);

    fireEvent.click(activeComment);

    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(onCommentClick).toHaveBeenCalledWith(comment);
  });

  it("入力履歴から外れたレス番号を再利用できる", () => {
    const { rerender } = render(
      <OverlayStage
        comments={[{ ...comment, text: "最初のレス" }]}
        stageWidth={600}
        stageHeight={32}
        laneHeight={32}
        playing
      />,
    );

    act(() => {
      scheduledFrame?.(0);
    });

    rerender(
      <OverlayStage
        comments={[{ ...comment, responseNumber: 2, text: "置き換え後のレス" }]}
        stageWidth={600}
        stageHeight={32}
        laneHeight={32}
        playing
      />,
    );
    act(() => {
      scheduledFrame?.(16);
    });

    expect(screen.getByText("置き換え後のレス")).toBeVisible();

    rerender(
      <OverlayStage
        comments={[{ ...comment, text: "再利用したレス" }]}
        stageWidth={600}
        stageHeight={32}
        laneHeight={32}
        playing
      />,
    );
    act(() => {
      scheduledFrame?.(32);
    });

    expect(screen.getByText("再利用したレス")).toBeVisible();
  });
});

// 画像取得の依存から拡張 API を初期化しないよう、画面テストでは通信境界を差し替える。
vi.mock("src/app/platform", () => ({ platform: { http: { fetch: vi.fn() } } }));

// このテストはレーンの配置と切替を対象とし、画像取得の事前確認は別のテストで検証する。
vi.mock("src/features/media/ui/ExternalImage", () => ({
  ExternalImage: (props: import("react").ComponentProps<"img">) => <img {...props} />,
}));
