import React, { useCallback, useMemo, useRef } from "react";
import { isTauriAndroidBuild } from "src/app/platform/runtime";
import { useConfigBooleanSetting } from "src/view/browser/hooks/use-config-boolean-setting";
import { useExternalLinkMenu } from "src/view/browser/hooks/use-external-link-menu";
import { useViewSurface } from "src/view/browser/hooks/use-view-surface";
import { hasMissingAnchorTarget, parseAnchorDisplayTargets } from "src/view/browser/utils/anchor";
import { ANCHOR_SELECTOR, ID_LINK_SELECTOR } from "src/view/browser/utils/constants";
import { getEventTargetElement } from "src/view/browser/utils/dom";
import { requestExternalLink } from "src/view/browser/utils/external-link";
import { EXTERNAL_LINK_CONFIRM_CONFIG_KEY } from "src/view/browser/utils/external-link-analysis";
import { parseInternalBrowserPageStrict } from "src/view/browser/utils/link-routing";
import {
  type ResBodyUrlClickHandler,
  RESPECT_DEFAULT_EXTERNAL,
  type UrlContextMenuHandler,
} from "src/view/browser/utils/link-routing";
import { normalizeIdLinkText } from "src/view/browser/utils/response-format";
import {
  highlightMatcherMatches,
  highlightSearchMatches,
} from "src/view/browser/utils/search-highlight";
import type { SearchOptions } from "src/view/browser/utils/search-normalize";
import type { ThreadHighlightMatchers } from "src/view/browser/utils/thread-query";

const PRIMARY_MOUSE_BUTTON = 0 as const;
const MIDDLE_MOUSE_BUTTON = 1 as const;

type EventConsumer = Pick<React.SyntheticEvent, "preventDefault" | "stopPropagation">;

type ResBodyInteractionHandlers = Pick<
  React.HTMLAttributes<HTMLDivElement>,
  | "onMouseOver"
  | "onMouseLeave"
  | "onMouseDown"
  | "onClick"
  | "onAuxClick"
  | "onContextMenu"
  | "onKeyDown"
>;

interface MiddleClickState {
  href: string | null;
  handled: boolean;
}

interface ResBodyProps {
  messageHtml: string;
  imageUrls?: readonly string[];
  onSaveImage?: (url: string) => void;
  /** スレフィルタの検索語から作った、欄ごとの強調用の判定器。 */
  searchHighlight?: ThreadHighlightMatchers;
  /** ページ内検索（Ctrl+F）の検索語と、本文の中で現在の一致が何番目か（なければ -1）。 */
  findQuery?: string;
  findOptions?: SearchOptions;
  findActiveOccurrence?: number;
  anchorPreviewDepth: number;
  onUrlClick: ResBodyUrlClickHandler;
  onUrlContextMenu: UrlContextMenuHandler;
  onMiddleClickStart?: () => void;
  onIdLinkClick: (id: string, e: React.MouseEvent) => void;
  onAnchorClick: (resNum: number) => void;
  onAnchorHover: (targets: number[], anchorRect: DOMRect, label: string, depth: number) => void;
  onAnchorLeave: (fromDepth: number) => void;
  ngResNums?: ReadonlySet<number>;
  /** 現在表示できるレスを共有し、本文とポップアップで欠損判定を揃える。 */
  resMap?: ReadonlyMap<number, unknown>;
}

function getAnchorHoverKey(anchor: HTMLElement): string {
  const label = anchor.textContent?.trim() ?? "";
  const rect = anchor.getBoundingClientRect();
  // hover中に親が再描画されると同じアンカーでもDOMノードが差し替わることがあるため、
  // ノード同一性ではなく表示位置込みの論理キーで同一hoverを判定する。
  return `${label}:${Math.round(rect.left)}:${Math.round(rect.top)}`;
}

function getAnchorElement(
  target: EventTarget | null,
  targetWindow: Window = globalThis.window,
): HTMLElement | null {
  const element = getEventTargetElement(target, targetWindow);
  const anchor = element?.closest<HTMLElement>("a, button[data-external-url]");
  if (!anchor) {
    return null;
  }

  // 別窓のWindowProxyではHTMLAnchorElementのコンストラクタが取得できないことがある。
  // closest("a")で要素種別は確定しているため、constructor依存で操作を捨てず、
  // イベント元のDocumentに属するアンカーをそのまま扱う。
  return anchor;
}

function getNavigableHref(anchor: HTMLElement): string | null {
  const href = anchor.getAttribute("data-external-url") ?? anchor.getAttribute("href") ?? "";
  if (!href || href.startsWith("javascript:") || href.startsWith("#")) {
    return null;
  }
  return href;
}

function stopEvent(event: EventConsumer): void {
  event.preventDefault();
  event.stopPropagation();
}

function isReplyAnchor(anchor: HTMLElement): boolean {
  return anchor.matches(ANCHOR_SELECTOR);
}

function isIdAnchor(anchor: HTMLElement): boolean {
  return anchor.matches(ID_LINK_SELECTOR);
}

function isManagedAnchor(anchor: HTMLElement): boolean {
  return isReplyAnchor(anchor) || isIdAnchor(anchor);
}

function consumeAnchorLeaveSuppression(
  suppressNextAnchorLeaveRef: React.MutableRefObject<boolean>,
): boolean {
  if (!suppressNextAnchorLeaveRef.current) {
    return false;
  }
  suppressNextAnchorLeaveRef.current = false;
  return true;
}

function armAnchorLeaveSuppression(
  suppressNextAnchorLeaveRef: React.MutableRefObject<boolean>,
): void {
  // middle click で別タブが開く瞬間は mouseleave が先に飛ぶことがあり、
  // その1回だけはアンカープレビュー close を抑止して誤クローズを防ぐ。
  suppressNextAnchorLeaveRef.current = true;
}

function rememberMiddleClick(
  middleClickStateRef: React.MutableRefObject<MiddleClickState>,
  href: string,
  handled: boolean,
): void {
  middleClickStateRef.current = { href, handled };
}

function consumeRememberedMiddleClick(
  middleClickStateRef: React.MutableRefObject<MiddleClickState>,
  href: string,
): MiddleClickState | null {
  if (middleClickStateRef.current.href !== href) {
    return null;
  }

  const remembered = middleClickStateRef.current;
  middleClickStateRef.current = { href: null, handled: false };
  return remembered;
}

function shouldHandleUrlClick(
  onUrlClick: ResBodyUrlClickHandler,
  href: string,
  button: 0 | 1,
  confirmExternal = false,
): boolean {
  return onUrlClick(href, button, confirmExternal ? undefined : RESPECT_DEFAULT_EXTERNAL) === true;
}

function useResBodyInteractionHandlers({
  anchorPreviewDepth,
  onUrlClick,
  onUrlContextMenu,
  onMiddleClickStart,
  onIdLinkClick,
  onAnchorClick,
  onAnchorHover,
  onAnchorLeave,
  viewWindow,
  openExternalMenu,
  onSaveImage,
}: Omit<ResBodyProps, "messageHtml" | "ngResNums"> & {
  viewWindow: Window;
  openExternalMenu: (url: string, event: React.MouseEvent<HTMLElement>) => void;
}): ResBodyInteractionHandlers {
  const hoveredAnchorKeyRef = useRef<string | null>(null);
  const middleClickStateRef = useRef<MiddleClickState>({
    href: null,
    handled: false,
  });
  const suppressNextAnchorLeaveRef = useRef(false);

  // OFF時の既定メニューを維持し、ON時の外部リンクだけを共通の確認メニューへ渡す。
  void onUrlContextMenu;

  const notifyAnchorLeave = useCallback(() => {
    if (consumeAnchorLeaveSuppression(suppressNextAnchorLeaveRef)) {
      return;
    }
    onAnchorLeave(anchorPreviewDepth);
  }, [anchorPreviewDepth, onAnchorLeave]);

  const clearHoveredAnchor = useCallback(() => {
    hoveredAnchorKeyRef.current = null;
  }, []);

  const handleMouseOver = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      // Androidの合成mouseoverはタップ後にも発生するため、プレビューの開閉には使わない。
      if (isTauriAndroidBuild()) return;
      const target = getEventTargetElement(e.target, viewWindow);
      const anchor = getAnchorElement(target, viewWindow);
      if (!anchor || !anchor.matches(ANCHOR_SELECTOR)) {
        if (hoveredAnchorKeyRef.current) {
          clearHoveredAnchor();
          notifyAnchorLeave();
        }
        return;
      }

      const label = anchor.textContent?.trim() ?? "";
      const anchorHoverKey = getAnchorHoverKey(anchor);
      if (hoveredAnchorKeyRef.current === anchorHoverKey) {
        return;
      }

      const targets = parseAnchorDisplayTargets(label);
      if (targets.length === 0) {
        clearHoveredAnchor();
        notifyAnchorLeave();
        return;
      }

      hoveredAnchorKeyRef.current = anchorHoverKey;
      // 同じアンカー上の細かなマウス移動では再配置せず、プレビューを安定表示させる。
      onAnchorHover(targets, anchor.getBoundingClientRect(), label, anchorPreviewDepth);
    },
    [anchorPreviewDepth, clearHoveredAnchor, notifyAnchorLeave, onAnchorHover, viewWindow],
  );

  const handleMouseLeave = useCallback(() => {
    clearHoveredAnchor();
    // タッチで開いたプレビューは指が離れても確認できるよう、外側のタップで閉じる。
    if (isTauriAndroidBuild()) return;
    notifyAnchorLeave();
  }, [clearHoveredAnchor, notifyAnchorLeave]);

  const handleMouseDown = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      if (e.button !== MIDDLE_MOUSE_BUTTON) {
        return;
      }

      const anchor = getAnchorElement(e.target, viewWindow);
      if (!anchor) {
        return;
      }

      armAnchorLeaveSuppression(suppressNextAnchorLeaveRef);
      onMiddleClickStart?.();

      if (isManagedAnchor(anchor)) {
        stopEvent(e);
        return;
      }

      const href = getNavigableHref(anchor);
      if (!href) {
        return;
      }

      const handled = shouldHandleUrlClick(
        onUrlClick,
        href,
        MIDDLE_MOUSE_BUTTON,
        anchor.hasAttribute("data-external-url"),
      );
      rememberMiddleClick(middleClickStateRef, href, handled);

      if (handled) {
        stopEvent(e);
      }
    },
    [onMiddleClickStart, onUrlClick, viewWindow],
  );

  const handleClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      const target = getEventTargetElement(e.target, viewWindow);
      const saveButton = target?.closest<HTMLElement>("button[data-save-image-url]");
      if (saveButton && onSaveImage) {
        stopEvent(e);
        const url = saveButton.dataset.saveImageUrl;
        if (url) onSaveImage(url);
        return;
      }
      const anchor = getAnchorElement(e.target, viewWindow);
      if (!anchor) {
        return;
      }

      if (isIdAnchor(anchor)) {
        stopEvent(e);
        onIdLinkClick(normalizeIdLinkText(anchor.textContent ?? ""), e);
        return;
      }

      if (isReplyAnchor(anchor)) {
        stopEvent(e);
        if (anchor.classList.contains("disabled")) {
          return;
        }

        const label = anchor.textContent?.trim() ?? "";
        const targets = parseAnchorDisplayTargets(label);
        if (targets.length > 0) {
          if (isTauriAndroidBuild()) {
            onAnchorHover(targets, anchor.getBoundingClientRect(), label, anchorPreviewDepth);
            return;
          }
          // NGレスもスレ内にプレースホルダーとして存在するため、通常レスと同じくジャンプできる。
          onAnchorClick(targets[0]);
        }
        return;
      }

      const href = getNavigableHref(anchor);
      if (!href) {
        return;
      }

      if (anchor.hasAttribute("data-external-url") && (e.ctrlKey || e.metaKey || e.shiftKey)) {
        stopEvent(e);
        requestExternalLink(href, {
          sourceWindow: viewWindow,
          active: !(e.ctrlKey || e.metaKey),
          newWindow: e.shiftKey,
        });
        return;
      }
      if (
        shouldHandleUrlClick(
          onUrlClick,
          href,
          PRIMARY_MOUSE_BUTTON,
          anchor.hasAttribute("data-external-url"),
        )
      ) {
        stopEvent(e);
      }
    },
    [
      anchorPreviewDepth,
      onAnchorClick,
      onAnchorHover,
      onIdLinkClick,
      onSaveImage,
      onUrlClick,
      viewWindow,
    ],
  );

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      if (e.key !== "Enter" || e.repeat) {
        return;
      }

      const anchor = getAnchorElement(e.target, viewWindow);
      if (!anchor || !isManagedAnchor(anchor)) {
        return;
      }

      // hrefなしのリンクも従来のアンカーと同じくEnterで有効化する。
      e.preventDefault();
      anchor.click();
    },
    [viewWindow],
  );

  const handleAuxClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      const anchor = getAnchorElement(e.target, viewWindow);
      if (!anchor) {
        return;
      }

      if (e.button === MIDDLE_MOUSE_BUTTON) {
        armAnchorLeaveSuppression(suppressNextAnchorLeaveRef);
        onMiddleClickStart?.();
      }

      if (isIdAnchor(anchor)) {
        stopEvent(e);
        return;
      }

      const href = getNavigableHref(anchor);
      if (!href || e.button !== MIDDLE_MOUSE_BUTTON) {
        return;
      }

      const remembered = consumeRememberedMiddleClick(middleClickStateRef, href);
      if (remembered) {
        if (remembered.handled) {
          stopEvent(e);
        }
        return;
      }

      if (
        shouldHandleUrlClick(
          onUrlClick,
          href,
          MIDDLE_MOUSE_BUTTON,
          anchor.hasAttribute("data-external-url"),
        )
      ) {
        stopEvent(e);
      }
    },
    [onMiddleClickStart, onUrlClick, viewWindow],
  );

  const handleContextMenu = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      const anchor = getAnchorElement(e.target, viewWindow);
      if (!anchor || isManagedAnchor(anchor)) {
        return;
      }

      const href = getNavigableHref(anchor);
      if (!href) {
        return;
      }

      if (anchor.hasAttribute("data-external-url")) openExternalMenu(href, e);

      // それ以外のリンクは従来どおりネイティブメニューを優先する。
    },
    [openExternalMenu, viewWindow],
  );

  return {
    onMouseOver: handleMouseOver,
    onMouseLeave: handleMouseLeave,
    onMouseDown: handleMouseDown,
    onClick: handleClick,
    onKeyDown: handleKeyDown,
    onAuxClick: handleAuxClick,
    onContextMenu: handleContextMenu,
  };
}

export const ResBody: React.FC<ResBodyProps> = React.memo(
  ({
    messageHtml,
    imageUrls,
    onSaveImage,
    searchHighlight,
    findQuery = "",
    findOptions,
    findActiveOccurrence = -1,
    anchorPreviewDepth,
    onUrlClick,
    onUrlContextMenu,
    onMiddleClickStart,
    onIdLinkClick,
    onAnchorClick,
    onAnchorHover,
    onAnchorLeave,
    ngResNums,
    resMap,
  }) => {
    const { window: viewWindow, document: viewDocument } = useViewSurface();
    const { value: confirmExternal } = useConfigBooleanSetting(EXTERNAL_LINK_CONFIRM_CONFIG_KEY);
    const { menu, openMenu } = useExternalLinkMenu();
    const interactionHandlers = useResBodyInteractionHandlers({
      anchorPreviewDepth,
      onUrlClick,
      onUrlContextMenu,
      onMiddleClickStart,
      onIdLinkClick,
      onAnchorClick,
      onAnchorHover,
      onAnchorLeave,
      viewWindow,
      openExternalMenu: openMenu,
      onSaveImage,
    });
    const highlightedMessageHtml = useMemo(() => {
      const searched = searchHighlight?.body
        ? highlightMatcherMatches(messageHtml, searchHighlight.body)
        : messageHtml;
      // ページ内検索の一致は検索フィルタの強調に重ねて付け、どちらの一致も見えるようにする。
      return highlightSearchMatches(searched, findQuery, {
        className: "res__find-match",
        activeIndex: findActiveOccurrence,
        activeClassName: "res__find-match--current",
        searchOptions: findOptions,
      });
    }, [findActiveOccurrence, findOptions, findQuery, messageHtml, searchHighlight]);
    const decoratedMessageHtml = useMemo(() => {
      if (
        !confirmExternal &&
        !imageUrls?.length &&
        (ngResNums == null || ngResNums.size === 0) &&
        resMap == null
      ) {
        return highlightedMessageHtml;
      }

      // 変更理由: innerHTMLを描画した後にclassListを変更すると、レス更新時のDOM差し替えと
      // 競合して一瞬だけ通常色へ戻る。描画するHTMLそのものへ状態クラスを含めることで、
      // NG対象・欠損対象のアンカーを常に同じフレームで表示する。
      const template = viewDocument.createElement("template");
      template.innerHTML = highlightedMessageHtml;
      if (imageUrls?.length && onSaveImage) {
        const imageSet = new Set(imageUrls);
        for (const anchor of template.content.querySelectorAll<HTMLAnchorElement>("a[href]")) {
          const href = anchor.getAttribute("href") ?? "";
          if (!imageSet.has(href)) continue;
          const button = viewDocument.createElement("button");
          button.type = "button";
          button.className = "res__image-save";
          button.dataset.saveImageUrl = href;
          button.setAttribute("aria-label", `画像を保存: ${href}`);
          button.title = "画像を保存";
          // 本文はHTMLとして描画するため、共通のDownloadアイコンと同じ図形を挿入する。
          button.innerHTML =
            '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M12 15V3"/><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/></svg>';
          anchor.after(button);
        }
      }
      if (confirmExternal) {
        for (const anchor of template.content.querySelectorAll<HTMLAnchorElement>("a[href]")) {
          const href = anchor.getAttribute("href") ?? "";
          if (
            !/^https?:/i.test(href) ||
            isManagedAnchor(anchor) ||
            parseInternalBrowserPageStrict(href)
          )
            continue;
          const button = viewDocument.createElement("button");
          button.type = "button";
          button.className = `${anchor.className} external-link-button`;
          button.setAttribute("data-external-url", href);
          button.title = anchor.title || href;
          button.innerHTML = anchor.innerHTML;
          anchor.replaceWith(button);
        }
      }
      for (const anchor of template.content.querySelectorAll<HTMLAnchorElement>(ANCHOR_SELECTOR)) {
        const targets = parseAnchorDisplayTargets(anchor.textContent?.trim() ?? "");
        // 範囲・複数参照も1つのアンカーとして操作されるため、1件でも欠損なら
        // 表示だけを強調する。クリックとホバーは既存どおり解決可能な番号へ渡す。
        const hasMissingTarget = resMap != null && hasMissingAnchorTarget(targets, resMap);
        anchor.classList.toggle(
          "anchor--ng-target",
          targets.some((target) => ngResNums?.has(target) ?? false),
        );
        anchor.classList.toggle("anchor--missing-target", hasMissingTarget);
      }
      return template.innerHTML;
    }, [
      confirmExternal,
      highlightedMessageHtml,
      imageUrls,
      onSaveImage,
      ngResNums,
      resMap,
      viewDocument,
    ]);
    // React 19 は dangerouslySetInnerHTML の object identity が変わると、
    // HTML文字列が同じでも innerHTML を再代入して選択中のText nodeを置換する。
    // 自動更新時の親再描画では同じHTMLを再利用し、ユーザーの選択範囲を保持する。
    const bodyMarkup = useMemo(() => ({ __html: decoratedMessageHtml }), [decoratedMessageHtml]);

    return (
      <>
        <div className="res__body" dangerouslySetInnerHTML={bodyMarkup} {...interactionHandlers} />
        {confirmExternal && menu}
      </>
    );
  },
);
ResBody.displayName = "ResBody";
