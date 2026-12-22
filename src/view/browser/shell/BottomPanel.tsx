import { X } from "lucide-react";
import { canCreateThread } from "packages/chlib/src/index";
import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { isTauriAndroidBuild } from "src/app/platform/runtime";
import { useAutoScrollState } from "src/features/auto-refresh/browser/use-auto-scroll-state";
import { WritePanelContent } from "src/features/write/ui/WritePanelContent";
import { useBottomPanel } from "src/view/browser/hooks/use-bottom-panel";
import { useViewSurface } from "src/view/browser/hooks/use-view-surface";
import { useTabStore } from "src/view/browser/state/tabs/use-tab-store";
import type { Page } from "src/view/browser/types";
import { getResizeObserverForWindow, isHTMLElementInWindow } from "src/view/browser/utils/dom";

/**
 * 下部パネルを出せる画面か。スレではレスの投稿に、スレ一覧ではスレ立てに使う。
 * Android版はスレ立てを初版の範囲外にしている。
 */
function canShowBottomPanel(page: Page): boolean {
  if (page.type === "thread") return true;
  return page.type === "threadList" && !isTauriAndroidBuild() && canCreateThread(page.boardUrl);
}

/**
 * 書き込み専用の下部パネル。
 * 変更理由: スレ一覧は2ペインで並べて見られるため、パネル内のタブで切り替える形をやめた。
 */
export const BottomPanel: React.FC = () => {
  const { viewPage } = useTabStore();
  // 変更理由: 下部パネルを別窓へ移しても、開閉直後の追従を
  // 元のWindowへ登録しないよう、表示先のイベント境界を揃える。
  const { window: viewWindow, document: viewDocument } = useViewSurface();
  const { canAutoScroll } = useAutoScrollState();
  const { isOpen, closePanel } = useBottomPanel();
  const isMobile = isTauriAndroidBuild();

  useEffect(() => {
    if (!isOpen || !isMobile) return;
    const handleBack = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      closePanel();
    };
    viewDocument.addEventListener("keydown", handleBack);
    return () => viewDocument.removeEventListener("keydown", handleBack);
  }, [closePanel, isMobile, isOpen, viewDocument]);

  const rootRef = useRef<HTMLDivElement>(null);
  const [sideOverlap, setSideOverlap] = useState(0);
  const wasOpenRef = useRef(false);
  const canAutoScrollWhenClosedRef = useRef(canAutoScroll);

  const canShow = canShowBottomPanel(viewPage);
  const previousPageTypeRef = useRef(viewPage.type);
  useEffect(() => {
    const previousPageType = previousPageTypeRef.current;
    previousPageTypeRef.current = viewPage.type;
    // 書き込みは表示中のスレ・板を対象にするため、別ページへ移動したら
    // 下部パネルを閉じて、板・スレの文脈がない状態で誤操作できないようにする。
    // スレとスレ一覧では書き込み欄の意味（レス投稿・スレ立て）が変わるので、行き来したときも閉じる。
    if (isOpen && (!canShow || previousPageType !== viewPage.type)) {
      closePanel();
    }
  }, [canShow, closePanel, isOpen, viewPage.type]);

  useEffect(() => {
    if (!isOpen) {
      canAutoScrollWhenClosedRef.current = canAutoScroll;
    }
  }, [canAutoScroll, isOpen]);

  useLayoutEffect(() => {
    const wasOpen = wasOpenRef.current;
    wasOpenRef.current = isOpen;

    const justOpened = !wasOpen && isOpen;
    if (!justOpened || viewPage.type !== "thread") {
      return;
    }

    if (!canAutoScroll && !canAutoScrollWhenClosedRef.current) {
      return;
    }

    // 2ペイン時は data-active な tab-panel が左右に1個ずつ存在するため、
    // document 全体ではなく自ペイン（.pane-column）配下に限定して、
    // 他ペインのスレッドを誤ってスクロールしないようにする。
    const scope = rootRef.current?.closest(".pane-column") ?? viewDocument;
    const activePanel = scope.querySelector(".content-area__tab-panel[data-active='true']");
    if (!isHTMLElementInWindow(activePanel, viewWindow)) {
      return;
    }

    const stickToBottom = () => {
      // 「線より下にいる時にパネルを開いた」ケースでは、
      // 直前まで見ていた最下部コンテキストを維持するため末尾へ寄せる。
      activePanel.scrollTop = activePanel.scrollHeight;
    };

    stickToBottom();
    const rafId = viewWindow.requestAnimationFrame(stickToBottom);
    return () => {
      viewWindow.cancelAnimationFrame(rafId);
    };
  }, [canAutoScroll, isOpen, viewDocument, viewPage.type, viewWindow]);

  useLayoutEffect(() => {
    const root = rootRef.current;
    const workspace = root?.closest(".browser-shell__workspace");
    const parent = root?.parentElement;
    if (!root || !workspace || !parent || !isOpen) return;
    let side: Element | null = null;
    const update = () => {
      const area = parent.getBoundingClientRect();
      const panel = root.getBoundingClientRect();
      const other = side?.getBoundingClientRect();
      const overlap =
        other &&
        other.left < area.right &&
        other.right > area.left &&
        other.top < panel.bottom &&
        other.bottom > panel.top
          ? Math.max(0, area.right - Math.max(area.left, other.left))
          : 0;
      setSideOverlap((previous) => (previous === overlap ? previous : overlap));
    };
    const ResizeObserverConstructor = getResizeObserverForWindow(viewWindow);
    const resizeObserver = ResizeObserverConstructor ? new ResizeObserverConstructor(update) : null;
    resizeObserver?.observe(parent);
    resizeObserver?.observe(root);
    const observeSide = () => {
      const next = workspace.querySelector(":scope > .side-panel");
      if (side !== next) {
        if (side) resizeObserver?.unobserve(side);
        side = next;
        if (side) resizeObserver?.observe(side);
      }
      update();
    };
    // サイドパネルが重なる配置でも、下部パネルの操作を内側へ避ける。
    const MutationObserverConstructor = (viewWindow as Window & typeof globalThis).MutationObserver;
    const mutationObserver = new MutationObserverConstructor(observeSide);
    mutationObserver.observe(workspace, { childList: true });
    viewWindow.addEventListener("resize", update);
    observeSide();
    return () => {
      resizeObserver?.disconnect();
      mutationObserver.disconnect();
      viewWindow.removeEventListener("resize", update);
    };
  }, [isOpen, viewWindow]);

  if (!isOpen || !canShow) return null;

  const closeLabel =
    viewPage.type === "threadList" ? "スレ立てパネルを閉じる" : "書き込みパネルを閉じる";
  const closeButton = (
    <button
      type="button"
      className="bottom-panel__close icon-button"
      onClick={closePanel}
      aria-label={closeLabel}
      title={closeLabel}
    >
      <X size={14} aria-hidden="true" />
    </button>
  );

  const panel = (
    <div ref={rootRef} className="bottom-panel" style={{ marginRight: isMobile ? 0 : sideOverlap }}>
      {/* 画面全体を使うスマホでは、投稿先のスレが隠れるため名前を出す。 */}
      {isMobile && (
        <div className="bottom-panel__header">
          <div className="bottom-panel__mobile-title">{viewPage.title}</div>
          {closeButton}
        </div>
      )}
      <div className="bottom-panel__body">
        <WritePanelContent />
      </div>
      {!isMobile && closeButton}
    </div>
  );
  // スマホではタブバーを含む画面全体を編集領域にする。Reactのペイン状態は共有する。
  const mobileHost = isMobile ? viewDocument.querySelector(".browser-shell") : null;
  return mobileHost ? createPortal(panel, mobileHost) : panel;
};
