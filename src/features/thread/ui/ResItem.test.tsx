import "@testing-library/jest-dom/vitest";

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import * as runtime from "src/app/platform/runtime";
import { NgStatusProvider } from "src/features/ng/browser/use-ng-status";
import { ResItem, type ResItemProps } from "src/features/thread/ui/ResItem";
import type { IRes } from "src/service-container/interfaces";
import { DEFAULT_SEARCH_OPTIONS } from "src/view/browser/utils/search-normalize";
import { compileThreadQuery } from "src/view/browser/utils/thread-query";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

const highlightOf = (query: string) => compileThreadQuery(query, DEFAULT_SEARCH_OPTIONS).highlight;

const ngMocks = vi.hoisted(() => ({
  configValue: "soft-ng",
  configUpdatedCallback: undefined as ((data: { key?: string }) => void) | undefined,
  configUpdatedCallbacks: new Set<(data: { key?: string }) => void>(),
}));

vi.mock("src/service-container/index", () => ({
  container: {
    config: {
      // 変更理由: 既定値を外部リンク確認・画像の手動取得ありへ変えたため、リンクと画像の既定動作を見る本テストではoffにする。
      get: (key: string) => {
        if (key === "display_ng") return ngMocks.configValue;
        return key === "confirm_external_links" || key === "manual_image_loading" ? "off" : null;
      },
      ready: (callback: () => void) => callback(),
    },
    message: {
      on: (_type: string, callback: (data: { key?: string }) => void) => {
        ngMocks.configUpdatedCallbacks.add(callback);
        ngMocks.configUpdatedCallback = (data) => {
          for (const listener of ngMocks.configUpdatedCallbacks) listener(data);
        };
      },
      off: (_type: string, callback: (data: { key?: string }) => void) => {
        ngMocks.configUpdatedCallbacks.delete(callback);
      },
    },
  },
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  ngMocks.configValue = "soft-ng";
  ngMocks.configUpdatedCallback = undefined;
  ngMocks.configUpdatedCallbacks.clear();
});

vi.mock("src/view/browser/utils/response-format", async () => {
  const actual = await vi.importActual<typeof import("src/view/browser/utils/response-format")>(
    "src/view/browser/utils/response-format",
  );
  return {
    ...actual,
    decodeResponseHtml: () => ({
      nameHtml: "名無しさん",
      mailHtml: "",
      otherHtml: "",
      // res__link クラス付きのアンカーを含めることで、
      // 右クリックのコンテキストメニュー委譲テストで a.res__link セレクタが解決できるようにする。
      messageHtml: '<a href="https://example.com/page" class="res__link">リンク</a>',
      isNameAnchor: false,
    }),
  };
});

vi.mock("src/core/util/url-media", async () => {
  const actual =
    await vi.importActual<typeof import("src/core/util/url-media")>("src/core/util/url-media");
  return {
    ...actual,
    extractUrlsFromMessage: () => ["https://example.com/page", "https://example.com/image.jpg"],
    toViewerImageUrl: (rawUrl: string) => (rawUrl.endsWith(".jpg") ? rawUrl : null),
  };
});

const BASE_RES: IRes = {
  num: 1,
  name: "名無しさん",
  mail: "",
  date: "2026/04/22",
  message: "本文",
};

describe("ResItem", () => {
  it("Androidではアンカーを含むレスのタップでツリーを開き、リンクやIDの操作を優先する", () => {
    const android = vi.spyOn(runtime, "isTauriAndroidBuild").mockReturnValue(true);
    const onRepClick = vi.fn();
    const onOpenRootReplyTree = vi.fn();
    const onIdClick = vi.fn();
    const { container } = renderNgRes(
      { ...BASE_RES, id: "example", message: "&gt;&gt;2 本文" },
      { repCount: 0, onRepClick, onOpenRootReplyTree, onIdClick },
    );
    fireEvent.click(container.querySelector(".res__header")!, { clientX: 42, clientY: 60 });
    expect(onOpenRootReplyTree).toHaveBeenCalledWith(
      1,
      expect.objectContaining({ clientX: 42, clientY: 60 }),
    );
    onOpenRootReplyTree.mockClear();
    fireEvent.click(screen.getByText("リンク"));
    fireEvent.click(container.querySelector(".res__id")!);
    expect(onIdClick).toHaveBeenCalledOnce();
    expect(onOpenRootReplyTree).not.toHaveBeenCalled();
    const selection = vi
      .spyOn(window, "getSelection")
      .mockReturnValue({ isCollapsed: false } as Selection);
    fireEvent.click(container.querySelector(".res__header")!);
    expect(onOpenRootReplyTree).not.toHaveBeenCalled();
    selection.mockRestore();
    android.mockReturnValue(false);
    fireEvent.click(container.querySelector(".res__header")!);
    expect(onOpenRootReplyTree).not.toHaveBeenCalled();
  });

  it("Androidでは本文にアンカーがなくても返信のあるレスならツリーを開く", () => {
    vi.spyOn(runtime, "isTauriAndroidBuild").mockReturnValue(true);
    const onOpenRootReplyTree = vi.fn();
    const { container } = renderNgRes(BASE_RES, { repCount: 1, onOpenRootReplyTree });
    fireEvent.click(container.querySelector(".res__body")!);
    expect(onOpenRootReplyTree).toHaveBeenCalledWith(1, expect.anything());
  });

  it("Androidではアンカーも返信もないレスのタップでツリーを開かない", () => {
    vi.spyOn(runtime, "isTauriAndroidBuild").mockReturnValue(true);
    const onOpenRootReplyTree = vi.fn();
    const { container } = renderNgRes(BASE_RES, { onOpenRootReplyTree });
    fireEvent.click(container.querySelector(".res__body")!);
    expect(onOpenRootReplyTree).not.toHaveBeenCalled();
  });
  it("1番と同日・同じIDのレスにスレ主バッジを表示する", () => {
    const first = { ...BASE_RES, id: "starter" };
    const reply = { ...first, num: 2, date: "2026/04/22 18:00:00" };
    const { container } = renderNgRes(reply, { resMap: new Map([[1, first]]) });
    expect(container.querySelector(".res__badge--starter")).toHaveTextContent("スレ主");
  });
  it("コンパクト表示では、ほかに印のない1番でも本文の右上にスレ主バッジを表示する", () => {
    // IDも返信もない1番は、スレ主バッジだけで右上の欄を出す必要がある。
    const { container } = renderNgRes({ ...BASE_RES, id: undefined }, { compact: true });
    expect(container.querySelector(".res__main-meta .res__badge--starter")).toHaveTextContent(
      "スレ主",
    );
    expect(container.querySelector(".res__header .res__badge--starter")).toBeNull();
  });
  it("取得済みレスで1回のIDだけ卵を表示する", () => {
    const single = renderNgRes({ ...BASE_RES, id: "example-id" }, { idCount: 1 });
    expect(screen.getByRole("img", { name: "単発ID" })).toHaveAttribute(
      "title",
      "単発ID（取得済みレスで1回）",
    );
    single.unmount();
    const repeated = renderNgRes({ ...BASE_RES, id: "example-id" }, { idCount: 2 });
    expect(screen.queryByRole("img", { name: "単発ID" })).not.toBeInTheDocument();
    repeated.unmount();
    renderNgRes({ ...BASE_RES, id: "example-id" }, { idCount: 0 });
    expect(screen.queryByRole("img", { name: "単発ID" })).not.toBeInTheDocument();
  });

  it("レス自身の入場アニメーションが完了したときだけ表示完了を通知する", () => {
    const onEntryDisplayed = vi.fn();
    const { container } = renderNgRes(BASE_RES, { animateEntry: true, onEntryDisplayed });
    const article = container.querySelector("article")!;
    const body = container.querySelector(".res__body")!;
    const endAnimation = (target: Element, animationName: string) => {
      // jsdomにAnimationEventがない場合はReactがWebKit名へ切り替えるため、同じイベント名を使う。
      const event = new Event("AnimationEvent" in window ? "animationend" : "webkitAnimationEnd", {
        bubbles: true,
      });
      Object.defineProperty(event, "animationName", { value: animationName });
      fireEvent(target, event);
    };
    expect(onEntryDisplayed).not.toHaveBeenCalled();
    endAnimation(body, "live-chat-enter");
    endAnimation(article, "別のアニメーション");
    expect(onEntryDisplayed).not.toHaveBeenCalled();
    endAnimation(article, "live-chat-enter");
    expect(onEntryDisplayed).toHaveBeenCalledWith(1);
    expect(onEntryDisplayed).toHaveBeenCalledOnce();
  });

  it("入場しないNGプレースホルダーも描画後に表示完了を通知する", () => {
    const onEntryDisplayed = vi.fn();
    renderNgRes({ ...BASE_RES, ng: { type: "Body" } }, { animateEntry: true, onEntryDisplayed });
    expect(screen.getByRole("button", { name: "レス1の内容を表示" })).toBeInTheDocument();
    expect(onEntryDisplayed).toHaveBeenCalledWith(1);
  });

  it("soft-ngではNGレスを表示・再非表示・再表示できる", () => {
    const ngRes: IRes = {
      ...BASE_RES,
      ng: { type: "Body", ruleDescription: 'hide:\n  when body contains "本文"' },
    };
    const { container } = renderNgRes(ngRes);

    const placeholder = screen.getByRole("button", { name: "レス1の内容を表示" });
    expect(placeholder).toHaveAttribute("data-res-num", "1");
    expect(container.querySelector(".res__body")).not.toBeInTheDocument();

    fireEvent.click(placeholder);

    expect(container.querySelector(".res__body")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "レス1をNG表示に戻す" }));

    expect(screen.getByRole("button", { name: "レス1の内容を表示" })).toBeInTheDocument();
    expect(container.querySelector(".res__body")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "レス1の内容を表示" }));
    expect(container.querySelector(".res__body")).toBeInTheDocument();
  });

  it("soft-ngの表示状態を親が持つときは、描画し直しても表示したままにする", () => {
    const ngRes: IRes = { ...BASE_RES, ng: { type: "Body" } };
    const onNgRevealedChange = vi.fn();
    const first = renderNgRes(ngRes, { ngRevealed: false, onNgRevealedChange });
    fireEvent.click(screen.getByRole("button", { name: "レス1の内容を表示" }));
    // 表示状態は親へ伝えるだけで、レス自身では切り替えない。
    expect(onNgRevealedChange).toHaveBeenCalledWith(1, true);
    expect(first.container.querySelector(".res__body")).not.toBeInTheDocument();
    first.unmount();

    // 仮想リストで範囲外へ外れて描画し直した状態を再現する。
    const second = renderNgRes(ngRes, { ngRevealed: true, onNgRevealedChange });
    expect(second.container.querySelector(".res__body")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "レス1をNG表示に戻す" }));
    expect(onNgRevealedChange).toHaveBeenLastCalledWith(1, false);
  });

  it("hard-ngではNGレスをDOMへ描画しない", () => {
    ngMocks.configValue = "hard-ng";
    const ngRes: IRes = { ...BASE_RES, ng: { type: "Body" } };

    const { container } = renderNgRes(ngRes);

    expect(container.querySelector("[data-res-num='1']")).not.toBeInTheDocument();
  });

  it("highlight-ngではNGレスの本文を表示し、強調クラスを付ける", () => {
    ngMocks.configValue = "highlight-ng";
    const ngRes: IRes = { ...BASE_RES, ng: { type: "Body" } };

    const { container } = renderNgRes(ngRes);

    expect(container.querySelector("[data-res-num='1']")).toHaveClass("res--ng-highlight");
    expect(container.querySelector(".res__body")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "レス1の内容を表示" })).not.toBeInTheDocument();
  });

  it("設定をhard-ngへ変更すると表示中のNGレスを隠す", () => {
    const ngRes: IRes = { ...BASE_RES, ng: { type: "Body" } };
    const { container } = renderNgRes(ngRes);

    fireEvent.click(screen.getByRole("button", { name: "レス1の内容を表示" }));
    expect(container.querySelector(".res__body")).toBeInTheDocument();

    ngMocks.configValue = "hard-ng";
    // モックした設定通知を使い、設定画面の保存結果が既存レスへ反映される経路を確認する。
    act(() => {
      ngMocks.configUpdatedCallback?.({ key: "display_ng" });
    });
    expect(container.querySelector("[data-res-num='1']")).not.toBeInTheDocument();
  });

  it("NGでないレスは表示方式に関係なく通常表示する", () => {
    ngMocks.configValue = "hard-ng";
    const { container } = renderNgRes(BASE_RES);

    expect(container.querySelector("[data-res-num='1']")).toBeInTheDocument();
  });

  it("検索対象に選んだ欄だけをハイライトする", () => {
    const props = {
      res: { ...BASE_RES, id: "リンク" },
      idPos: 0,
      idCount: 0,
      repCount: 0,
      isOwn: false,
      isReplyToOwn: false,
      isImageBlurred: false,
      imageBlurRadius: 4,
      miniAa: false,
      messageProtocol: "https:",
      onIdClick: () => {},
      onRepClick: () => {},
      onUrlClick: () => true,
      onUrlContextMenu: () => true,
      onAnchorClick: () => {},
      onAnchorHover: () => {},
      onAnchorLeave: () => {},
      onContextMenu: () => {},
      searchHighlight: highlightOf("リンク"),
    };
    const { container, rerender } = render(<ResItem {...props} />);

    expect(container.querySelector(".res__body mark")).toHaveTextContent("リンク");
    expect(container.querySelector(".res__id mark")).not.toBeInTheDocument();

    rerender(<ResItem {...props} searchHighlight={highlightOf("id:リンク")} />);

    expect(container.querySelector(".res__body mark")).not.toBeInTheDocument();
    expect(container.querySelector(".res__id mark")).toHaveTextContent("リンク");

    rerender(<ResItem {...props} searchHighlight={highlightOf("name:名無しさん")} />);

    expect(container.querySelector(".res__name mark")).toHaveTextContent("名無しさん");
    expect(container.querySelector(".res__body mark")).not.toBeInTheDocument();
  });

  it("返信数に応じてレス番号と返信ラベルに同じ強調色クラスを付与する", () => {
    const { rerender } = render(
      <ResItem
        res={BASE_RES}
        idPos={0}
        idCount={0}
        repCount={3}
        isOwn={false}
        isReplyToOwn={false}
        isImageBlurred={false}
        imageBlurRadius={4}
        miniAa={false}
        messageProtocol="https:"
        onIdClick={() => {}}
        onRepClick={() => {}}
        onUrlClick={() => true}
        onUrlContextMenu={() => true}
        onAnchorClick={() => {}}
        onAnchorHover={() => {}}
        onAnchorLeave={() => {}}
        onContextMenu={() => {}}
      />,
    );

    expect(containerQueryByClass("res__num")).toHaveClass("res__num--warm");
    expect(screen.getByText("返信(3)")).toHaveClass("res__rep--warm");

    rerender(
      <ResItem
        res={BASE_RES}
        idPos={0}
        idCount={0}
        repCount={5}
        isOwn={false}
        isReplyToOwn={false}
        isImageBlurred={false}
        imageBlurRadius={4}
        miniAa={false}
        messageProtocol="https:"
        onIdClick={() => {}}
        onRepClick={() => {}}
        onUrlClick={() => true}
        onUrlContextMenu={() => true}
        onAnchorClick={() => {}}
        onAnchorHover={() => {}}
        onAnchorLeave={() => {}}
        onContextMenu={() => {}}
      />,
    );

    expect(containerQueryByClass("res__num")).toHaveClass("res__num--hot");
    expect(screen.getByText("返信(5)")).toHaveClass("res__rep--hot");

    // 10件以上はミニマップの三角と同じ3段階目（紫）にそろえる。
    rerender(
      <ResItem
        res={BASE_RES}
        idPos={0}
        idCount={0}
        repCount={10}
        isOwn={false}
        isReplyToOwn={false}
        isImageBlurred={false}
        imageBlurRadius={4}
        miniAa={false}
        messageProtocol="https:"
        onIdClick={() => {}}
        onRepClick={() => {}}
        onUrlClick={() => true}
        onUrlContextMenu={() => true}
        onAnchorClick={() => {}}
        onAnchorHover={() => {}}
        onAnchorLeave={() => {}}
        onContextMenu={() => {}}
      />,
    );

    expect(containerQueryByClass("res__num")).toHaveClass("res__num--blaze");
    expect(containerQueryByClass("res__num")).not.toHaveClass("res__num--hot");
    expect(screen.getByText("返信(10)")).toHaveClass("res__rep--blaze");
  });

  it("本文リンクは既定メニューを使い、画像はビューアのメニューを開く", () => {
    const onContextMenu = vi.fn();

    const { container } = render(
      <ResItem
        res={BASE_RES}
        idPos={0}
        idCount={0}
        repCount={0}
        isOwn={false}
        isReplyToOwn={false}
        isImageBlurred={false}
        imageBlurRadius={4}
        miniAa={false}
        messageProtocol="https:"
        onIdClick={() => {}}
        onRepClick={() => {}}
        onUrlClick={() => true}
        onUrlContextMenu={() => true}
        onAnchorClick={() => {}}
        onAnchorHover={() => {}}
        onAnchorLeave={() => {}}
        onContextMenu={onContextMenu}
      />,
    );

    const link = container.querySelector("a.res__link") as HTMLAnchorElement;
    const thumb = container.querySelector("a.res__thumb") as HTMLAnchorElement;
    const linkEvent = new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
    });
    const thumbEvent = new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
    });

    act(() => {
      link.dispatchEvent(linkEvent);
      thumb.dispatchEvent(thumbEvent);
    });

    expect(onContextMenu).not.toHaveBeenCalled();
    expect(linkEvent.defaultPrevented).toBe(false);
    expect(thumbEvent.defaultPrevented).toBe(true);
    expect(screen.getByRole("menuitem", { name: "ビューアで開く" })).toBeInTheDocument();
  });

  it("本文のID右クリックはヘッダーと同じレスメニューを開く", () => {
    const onContextMenu = vi.fn((event: React.MouseEvent, _res: IRes) => event.preventDefault());
    const res = { ...BASE_RES, id: "HEADER" };
    const { container } = render(
      <ResItem
        res={res}
        idPos={0}
        idCount={0}
        repCount={0}
        isOwn={false}
        isReplyToOwn={false}
        isImageBlurred={false}
        imageBlurRadius={4}
        miniAa={false}
        messageProtocol="https:"
        onIdClick={() => {}}
        onRepClick={() => {}}
        onUrlClick={() => true}
        onUrlContextMenu={() => true}
        onAnchorClick={() => {}}
        onAnchorHover={() => {}}
        onAnchorLeave={() => {}}
        onContextMenu={onContextMenu}
      />,
    );
    const body = container.querySelector(".res__body")!;
    body.insertAdjacentHTML("beforeend", '<a class="anchor_id"><span>ID:OTHER</span></a>');
    const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
    act(() => {
      container
        .querySelector(".res__id")!
        .dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
      body.querySelector(".anchor_id span")!.dispatchEvent(event);
    });
    expect(onContextMenu).toHaveBeenCalledTimes(2);
    expect(onContextMenu.mock.calls.map((call) => call[1])).toEqual([res, res]);
    expect(event.defaultPrevented).toBe(true);
  });

  it("状態クラスはNG、自分、自分宛て返信の優先順位で解決する", () => {
    const { container, rerender } = render(
      <ResItem
        res={BASE_RES}
        idPos={0}
        idCount={0}
        repCount={0}
        isOwn={false}
        isReplyToOwn
        isImageBlurred={false}
        imageBlurRadius={4}
        miniAa={false}
        messageProtocol="https:"
        onIdClick={() => {}}
        onRepClick={() => {}}
        onUrlClick={() => true}
        onUrlContextMenu={() => true}
        onAnchorClick={() => {}}
        onAnchorHover={() => {}}
        onAnchorLeave={() => {}}
        onContextMenu={() => {}}
      />,
    );

    const article = container.querySelector("[data-res-num='1']");
    expect(article).toHaveClass("res--state-reply-to-own");
    expect(container.querySelector(".res__name")).toHaveClass("res__name--state-reply-to-own");

    rerender(
      <ResItem
        res={BASE_RES}
        idPos={0}
        idCount={0}
        repCount={0}
        isOwn
        isReplyToOwn
        isImageBlurred={false}
        imageBlurRadius={4}
        miniAa={false}
        messageProtocol="https:"
        onIdClick={() => {}}
        onRepClick={() => {}}
        onUrlClick={() => true}
        onUrlContextMenu={() => true}
        onAnchorClick={() => {}}
        onAnchorHover={() => {}}
        onAnchorLeave={() => {}}
        onContextMenu={() => {}}
      />,
    );

    expect(article).toHaveClass("res--own");
    expect(article).toHaveClass("res--reply-to-own");
    expect(article).toHaveClass("res--state-own");
    expect(container.querySelector(".res__name")).toHaveClass("res__name--own");
    expect(container.querySelector(".res__name")).toHaveClass("res__name--reply-to-own");
    expect(container.querySelector(".res__name")).toHaveClass("res__name--state-own");
    expect(screen.getByText("自分")).toBeInTheDocument();
    expect(screen.getByText("返信")).toBeInTheDocument();

    const ngRes: IRes = {
      ...BASE_RES,
      ng: { type: "Body", ruleDescription: "hide body contains" },
    };
    rerender(
      <ResItem
        res={ngRes}
        idPos={0}
        idCount={0}
        repCount={0}
        isOwn
        isReplyToOwn
        isImageBlurred={false}
        imageBlurRadius={4}
        miniAa={false}
        messageProtocol="https:"
        onIdClick={() => {}}
        onRepClick={() => {}}
        onUrlClick={() => true}
        onUrlContextMenu={() => true}
        onAnchorClick={() => {}}
        onAnchorHover={() => {}}
        onAnchorLeave={() => {}}
        onContextMenu={() => {}}
      />,
    );

    // NG化では通常レスがplaceholderへ置き換わるため、rerender後のDOMを再取得して検証する。
    const ngArticle = container.querySelector("[data-res-num='1']");
    expect(ngArticle).toHaveClass("res--state-ng");
    fireEvent.click(ngArticle!);
    expect(container.querySelector(".res__name")).toHaveClass("res__name--state-ng");
    expect(container.querySelector(".res__badge--ng")).toHaveTextContent("NG");
  });

  it("検索語を一致した本文・名前・IDへそれぞれ表示する", () => {
    const searchableRes: IRes = { ...BASE_RES, id: "ABC123" };
    const { container, rerender } = render(
      <ResItem
        res={searchableRes}
        idPos={0}
        idCount={0}
        repCount={0}
        isOwn={false}
        isReplyToOwn={false}
        isImageBlurred={false}
        imageBlurRadius={4}
        miniAa={false}
        messageProtocol="https:"
        searchHighlight={highlightOf("リンク")}
        onIdClick={() => {}}
        onRepClick={() => {}}
        onUrlClick={() => true}
        onUrlContextMenu={() => true}
        onAnchorClick={() => {}}
        onAnchorHover={() => {}}
        onAnchorLeave={() => {}}
        onContextMenu={() => {}}
      />,
    );

    expect(container.querySelector(".res__body mark")?.textContent).toBe("リンク");

    rerender(
      <ResItem
        res={searchableRes}
        idPos={0}
        idCount={0}
        repCount={0}
        isOwn={false}
        isReplyToOwn={false}
        isImageBlurred={false}
        imageBlurRadius={4}
        miniAa={false}
        messageProtocol="https:"
        searchHighlight={highlightOf("name:名無しさん")}
        onIdClick={() => {}}
        onRepClick={() => {}}
        onUrlClick={() => true}
        onUrlContextMenu={() => true}
        onAnchorClick={() => {}}
        onAnchorHover={() => {}}
        onAnchorLeave={() => {}}
        onContextMenu={() => {}}
      />,
    );

    expect(container.querySelector(".res__name mark")?.textContent).toBe("名無しさん");

    rerender(
      <ResItem
        res={searchableRes}
        idPos={0}
        idCount={0}
        repCount={0}
        isOwn={false}
        isReplyToOwn={false}
        isImageBlurred={false}
        imageBlurRadius={4}
        miniAa={false}
        messageProtocol="https:"
        searchHighlight={highlightOf("id:ABC")}
        onIdClick={() => {}}
        onRepClick={() => {}}
        onUrlClick={() => true}
        onUrlContextMenu={() => true}
        onAnchorClick={() => {}}
        onAnchorHover={() => {}}
        onAnchorLeave={() => {}}
        onContextMenu={() => {}}
      />,
    );

    expect(container.querySelector(".res__id mark")?.textContent).toBe("ABC");
  });
});

describe("コンパクト表示", () => {
  afterEach(cleanup);

  const target = {
    num: 1,
    name: "名無し",
    message: "元のレス",
    date: "2026/01/01(木) 10:00:00",
  } as IRes;
  const reply = {
    num: 2,
    name: "名無し",
    message: "&gt;&gt;1<br>それな",
    date: "2026/01/01(木) 10:01:00",
  } as IRes;
  const resMap = new Map([
    [1, target],
    [2, reply],
  ]);

  // 本文のHTML化はこのテストでは差し替えているため、アンカー行の除去は reply-preview.test.ts で確かめる。
  it("有効なときだけコンパクト表示のクラスを付ける", () => {
    const compact = renderNgRes(reply, { compact: true, resMap });
    expect(compact.container.querySelector(".res--compact")).not.toBeNull();
    expect(compact.container.querySelector(".res__reply-preview")).not.toBeNull();
    expect(compact.container.querySelector(".res__reply-preview-number")?.textContent).toBe(">>1");
    compact.unmount();

    const normal = renderNgRes(reply, { resMap });
    expect(normal.container.querySelector(".res--compact")).toBeNull();
    expect(normal.container.querySelector(".res__reply-preview-number")?.textContent).toBe(">>1");
  });

  it("バッジ・ID・返信数を左カラムに入れず、本文の右上にまとめる", () => {
    const withId = { ...target, id: "dummy001" } as IRes;
    const compact = renderNgRes(withId, { compact: true, repCount: 2, idCount: 1, isOwn: true });
    expect(compact.container.querySelector(".res__header")?.textContent).not.toMatch(/自分|返信/u);
    expect(compact.container.querySelector(".res__main-meta")).toHaveTextContent(
      "自分返信(2)dummy001",
    );
    compact.unmount();

    const normal = renderNgRes(withId, { repCount: 2, idCount: 1, isOwn: true });
    expect(normal.container.querySelector(".res__main-meta")).toBeNull();
    expect(normal.container.querySelector(".res__header")?.textContent).toMatch(/自分.*返信\(2\)/u);
  });
});

function containerQueryByClass(className: string): HTMLElement {
  const el = document.querySelector(`.${className}`);
  if (!(el instanceof HTMLElement)) {
    throw new Error(`Element not found: .${className}`);
  }
  return el;
}

function renderNgRes(
  res: IRes,
  entryProps: Partial<
    Pick<
      ResItemProps,
      | "animateEntry"
      | "onEntryDisplayed"
      | "ngRevealed"
      | "onNgRevealedChange"
      | "idCount"
      | "repCount"
      | "isOwn"
      | "onRepClick"
      | "onOpenRootReplyTree"
      | "onIdClick"
      | "compact"
      | "resMap"
    >
  > = {},
) {
  return render(
    <NgStatusProvider>
      <ResItem
        res={res}
        idPos={0}
        idCount={entryProps.idCount ?? 0}
        repCount={0}
        isOwn={false}
        isReplyToOwn={false}
        isImageBlurred={false}
        imageBlurRadius={4}
        miniAa={false}
        messageProtocol="https:"
        onIdClick={() => {}}
        onRepClick={() => {}}
        onUrlClick={() => true}
        onUrlContextMenu={() => true}
        onAnchorClick={() => {}}
        onAnchorHover={() => {}}
        onAnchorLeave={() => {}}
        onContextMenu={() => {}}
        {...entryProps}
      />
    </NgStatusProvider>,
  );
}

// 画像取得の依存から拡張 API を初期化しないよう、画面テストでは通信境界を差し替える。
vi.mock("src/app/platform", () => ({ platform: { http: { fetch: vi.fn() } } }));
