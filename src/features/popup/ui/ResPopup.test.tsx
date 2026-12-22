import "@testing-library/jest-dom/vitest";

import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type React from "react";
import { NgStatusProvider, useNgStatus } from "src/features/ng/browser/use-ng-status";
import { AnchorPreview } from "src/features/popup/ui/AnchorPreview";
import { ResPopup } from "src/features/popup/ui/ResPopup";
import { container } from "src/service-container";
import type { IRes } from "src/service-container/interfaces";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

function createRes(num: number, message: string, id = "ID:AAA"): IRes {
  return {
    num,
    name: `name-${num}`,
    mail: "",
    date: "2026/09/04(金) 12:00:00.000",
    id,
    message,
  };
}

const ITEMS = [createRes(1, "first message"), createRes(4, "second message")];
const BASE_PROPS: React.ComponentProps<typeof ResPopup> = {
  x: 16,
  y: 16,
  title: "ID:AAA (2件)",
  items: ITEMS,
  messageProtocol: "https:",
  repIndex: new Map(),
  idIndex: new Map([["ID:AAA", new Set([1, 4])]]),
  onUrlClick: () => {},
  onUrlContextMenu: () => {},
  onIdLinkClick: () => {},
  onRepClick: () => {},
  onOpenRootReplyTree: () => {},
  resolveReplyTreeRoot: (resNum: number) => resNum,
  onAnchorClick: () => {},
  onAnchorHover: () => {},
  onAnchorLeave: () => {},
  onResContextMenu: () => {},
  onClose: () => {},
  threadTitle: "テストスレタイ",
  threadUrl: "https://example.com/test/read.cgi/board/123/",
};

describe("ResPopup", () => {
  const writeText = vi.fn<() => Promise<void>>();
  const writeClipboard = vi.fn<() => Promise<void>>();
  const clipboardItemCtor = vi.fn();
  const canvasContextStub = {
    fillRect: vi.fn(),
    fillText: vi.fn(),
    measureText: vi.fn((text: string) => ({ width: text.length * 7 })),
    scale: vi.fn(),
    strokeRect: vi.fn(),
    fillStyle: "",
    font: "",
    lineWidth: 1,
    strokeStyle: "",
  };

  class ClipboardItemMock {
    constructor(items: Record<string, Blob>) {
      clipboardItemCtor(items);
    }
  }

  beforeEach(() => {
    // コピー後の通知まで実行されるため、テストでも通知サービスを登録する。
    container.toast = { notify: vi.fn(), success: vi.fn(), error: vi.fn(), info: vi.fn() };
    writeText.mockResolvedValue();
    writeClipboard.mockResolvedValue();
    container.config = {
      get: vi.fn(() => "default"),
      set: vi.fn(),
      getAll: () => ({}),
      ready: (callback: () => void) => callback(),
    };
    container.message = {
      on: vi.fn(),
      off: vi.fn(),
      send: vi.fn(),
    };
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { write: writeClipboard, writeText },
    });
    vi.stubGlobal("ClipboardItem", ClipboardItemMock);
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(
      () => canvasContextStub as unknown as CanvasRenderingContext2D,
    );
    vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((callback: BlobCallback) => {
      callback(new Blob(["png"], { type: "image/png" }));
    });
    canvasContextStub.fillText.mockClear();
  });

  afterEach(() => {
    cleanup();
    writeText.mockReset();
    writeClipboard.mockReset();
    clipboardItemCtor.mockReset();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("IDの横に本文と同じ「何番目/件数」を表示する", () => {
    const { container } = render(<ResPopup {...BASE_PROPS} />);
    const ids = [...container.ownerDocument.querySelectorAll(".res__id")];
    expect(ids.map((element) => element.textContent)).toEqual(["ID:AAA(1/2)", "ID:AAA(2/2)"]);
  });

  it("返信先プレビューなどで開くIDポップアップにも「ツリー先頭から」を表示する", () => {
    const onOpenRootReplyTree = vi.fn();
    render(
      <ResPopup
        {...BASE_PROPS}
        items={[ITEMS[1]]}
        // レス4は起点のレス1へ遡れるので、押すと別のツリーが開く。
        resolveReplyTreeRoot={(resNum) => (resNum === 4 ? 1 : resNum)}
        onOpenRootReplyTree={onOpenRootReplyTree}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "ツリー先頭から" }));

    expect(onOpenRootReplyTree).toHaveBeenCalledWith(4, expect.any(Object));
  });

  it("ヘッダーメニューからIDレスを一括コピーできる", () => {
    render(<ResPopup {...BASE_PROPS} />);

    fireEvent.click(screen.getByRole("button", { name: "IDポップアップメニュー" }));
    fireEvent.click(screen.getByRole("button", { name: "IDのレスを一括コピー" }));

    expect(writeText).toHaveBeenCalledOnce();
    const copiedText = (writeText.mock.calls as unknown as Array<[string]>)[0]?.[0];
    expect(copiedText).toContain("1 name-1 ID:AAA");
    expect(copiedText).toContain("first message");
    expect(copiedText).toContain("4 name-4 ID:AAA");
    expect(copiedText).toContain("second message");
    expect(copiedText).toContain("テストスレタイ");
    expect(copiedText).toContain("https://example.com/test/read.cgi/board/123/");
  });

  it("hard-ngのレスをIDのポップアップとコピーから除き、アンカーのプレビューには出す", () => {
    vi.spyOn(container.config, "get").mockImplementation((key) =>
      key === "display_ng" ? "hard-ng" : "default",
    );
    const items = [
      createRes(1, "表示本文"),
      { ...createRes(2, "非表示本文"), ng: { type: "word" } },
    ];
    const { unmount } = render(
      <NgStatusProvider>
        <ResPopup {...BASE_PROPS} items={items} />
      </NgStatusProvider>,
    );
    expect(screen.getByText("表示本文")).toBeInTheDocument();
    expect(screen.queryByText("非表示本文")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "IDポップアップメニュー" }));
    fireEvent.click(screen.getByRole("button", { name: "IDのレスを一括コピー" }));
    expect((writeText.mock.calls as unknown as Array<[string]>)[0][0]).not.toContain("非表示本文");
    unmount();
    render(
      <NgStatusProvider>
        <AnchorPreview
          {...BASE_PROPS}
          items={items}
          depth={0}
          label=">>1"
          zIndex={1}
          onOpenRootReplyTree={() => {}}
          resolveReplyTreeRoot={(resNum) => resNum}
          onMouseEnter={() => {}}
          onMouseLeave={() => {}}
        />
      </NgStatusProvider>,
    );
    expect(screen.getByText("表示本文")).toBeInTheDocument();
    expect(screen.getByText("非表示本文")).toBeInTheDocument();
  });

  it("NGを一時解除するとhard-ngのレスもポップアップへ戻る", () => {
    vi.spyOn(container.config, "get").mockImplementation((key) =>
      key === "display_ng" ? "hard-ng" : "default",
    );
    const items = [{ ...createRes(2, "解除された本文"), ng: { type: "word" } }];
    function Toggle() {
      const { setNgTemporarilyDisabled } = useNgStatus();
      return <button onClick={() => setNgTemporarilyDisabled(true)}>解除</button>;
    }
    render(
      <NgStatusProvider>
        <Toggle />
        <ResPopup {...BASE_PROPS} items={items} />
      </NgStatusProvider>,
    );
    expect(screen.queryByText("解除された本文")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "解除" }));
    expect(screen.getByText("解除された本文")).toBeInTheDocument();
  });

  it("大量のIDレスは表示範囲だけを描画し、一括コピーには全件を含める", async () => {
    // jsdomにはレイアウトがないため、スクロール領域の高さを与える。
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(500);
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(520);
    const items = Array.from({ length: 1000 }, (_, index) =>
      createRes(index + 1, `message-${index + 1}`),
    );
    const { container: rendered } = render(<ResPopup {...BASE_PROPS} items={items} />);

    expect(rendered.querySelectorAll(".res").length).toBeGreaterThan(0);
    expect(rendered.querySelectorAll(".res").length).toBeLessThan(50);
    const body = rendered.querySelector(".res-popup__body") as HTMLElement;
    body.scrollTop = 200_000;
    fireEvent.scroll(body);
    await waitFor(() => expect(screen.getByText("message-1000")).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: "IDポップアップメニュー" }));
    fireEvent.click(screen.getByRole("button", { name: "IDのレスを一括コピー" }));
    const copiedText = (writeText.mock.calls as unknown as Array<[string]>)[0]?.[0];
    expect(copiedText).toContain("message-1");
    expect(copiedText).toContain("message-1000");
  });

  it("ヘッダーメニューから表示中のIDレスを画像としてコピーできる", async () => {
    render(<ResPopup {...BASE_PROPS} />);

    fireEvent.click(screen.getByRole("button", { name: "IDポップアップメニュー" }));
    fireEvent.click(screen.getByRole("button", { name: "IDのレスを画像としてコピー" }));

    await waitFor(() => expect(writeClipboard).toHaveBeenCalledOnce());
    expect(clipboardItemCtor).toHaveBeenCalledOnce();
    const drawnTexts = canvasContextStub.fillText.mock.calls.map(([text]) => text);
    expect(drawnTexts).toContain("ID:AAA (2件)");
    expect(drawnTexts).toContain("1 name-1 ID:AAA");
    expect(drawnTexts).toContain("4 name-4 ID:AAA");
    expect(drawnTexts).toContain("first message");
    expect(drawnTexts).toContain("second message");
  });

  it("IDポップアップのピン留めを切り替え、固定中は外側クリックで閉じない", () => {
    const onTogglePinned = vi.fn();
    const onClose = vi.fn();
    const { rerender, container: rendered } = render(
      <ResPopup {...BASE_PROPS} pinned={false} onTogglePinned={onTogglePinned} onClose={onClose} />,
    );

    fireEvent.click(screen.getByRole("button", { name: "IDポップアップメニュー" }));
    fireEvent.click(
      within(document.querySelector(".context-menu") as HTMLElement).getByRole("button", {
        name: "ピン留め",
      }),
    );
    expect(onTogglePinned).toHaveBeenCalledOnce();

    rerender(<ResPopup {...BASE_PROPS} pinned onTogglePinned={onTogglePinned} onClose={onClose} />);
    const popup = rendered.querySelector(".res-popup") as HTMLElement;
    expect(screen.getByRole("button", { name: "ピン留めを解除" })).toBeInTheDocument();

    fireEvent.mouseLeave(popup, { relatedTarget: document.body });
    fireEvent.mouseDown(document.body);

    expect(onClose).not.toHaveBeenCalled();
  });

  it("IDポップアップメニューは外側クリックで閉じる", () => {
    render(<ResPopup {...BASE_PROPS} />);

    fireEvent.click(screen.getByRole("button", { name: "IDポップアップメニュー" }));
    expect(screen.getByRole("button", { name: "IDのレスを一括コピー" })).toBeInTheDocument();

    fireEvent.mouseDown(document.body);

    expect(screen.queryByRole("button", { name: "IDのレスを一括コピー" })).not.toBeInTheDocument();
  });
});

// 画像取得の依存から拡張 API を初期化しないよう、画面テストでは通信境界を差し替える。
vi.mock("src/app/platform", () => ({ platform: { http: { fetch: vi.fn() } } }));
