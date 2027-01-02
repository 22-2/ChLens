import React, { useCallback, useEffect, useMemo, useState } from "react";
import { extractUrlsFromMessage, toViewerImageUrl } from "src/core/util/url-media";
import { useImgurAlbumMedia } from "src/features/media/application/imgur-album";
import { useImageSave } from "src/features/media/browser/use-image-save";
import { ResMediaGallery } from "src/features/media/ui/ResMediaGallery";
import {
  useIsNgTemporarilyDisabled,
  useNgDisplayMode,
} from "src/features/ng/browser/use-ng-status";
import { NgBadge } from "src/features/ng/ui/NgBadge";
import { NgResponsePlaceholder } from "src/features/ng/ui/NgResponsePlaceholder";
import type { ThreadFindField } from "src/features/thread/domain/thread-find";
import { ResBody } from "src/features/thread/ui/ResBody";
import { ResReplyPreview } from "src/features/thread/ui/ResReplyPreview";
import type { IRes } from "src/service-container";
import { ResDate } from "src/view/browser/components/ResDate";
import { useResLongPress } from "src/view/browser/hooks/use-res-long-press";
import { useViewSurface } from "src/view/browser/hooks/use-view-surface";
import { getEventTargetElement } from "src/view/browser/utils/dom";
import { getIdHeatColor } from "src/view/browser/utils/id-heat";
import type { UrlClickHandler, UrlContextMenuHandler } from "src/view/browser/utils/link-routing";
import { resolveNgDisplayMode } from "src/view/browser/utils/ng-display-mode";
import { getReplyHeatLevel } from "src/view/browser/utils/reply-heat";
import { buildReplyPreview, stripLeadingReplyAnchor } from "src/view/browser/utils/reply-preview";
import { shouldOpenReplyTreeOnTap } from "src/view/browser/utils/reply-tap";
import { isDefaultResName } from "src/view/browser/utils/res-name";
import { decodeResponseHtml } from "src/view/browser/utils/response-format";
import {
  findMatcherRanges,
  highlightMatcherMatches,
  highlightSearchMatches,
} from "src/view/browser/utils/search-highlight";
import {
  compileSearch,
  type SearchMatcher,
  type SearchOptions,
} from "src/view/browser/utils/search-normalize";
import type { ThreadHighlightMatchers } from "src/view/browser/utils/thread-query";
import { isThreadStarter } from "src/view/browser/utils/thread-starter";

const SEARCH_MATCH_CLASS = "res__search-match";
const FIND_MATCH_CLASS = "res__find-match";
const FIND_CURRENT_CLASS = "res__find-match--current";

function renderHighlightedText(
  text: string,
  matcher: SearchMatcher | null,
  className = SEARCH_MATCH_CLASS,
  activeIndex = -1,
): React.ReactNode {
  const ranges = matcher ? findMatcherRanges(text, matcher) : [];
  if (ranges.length === 0) {
    return text;
  }

  const parts: React.ReactNode[] = [];
  let cursor = 0;
  for (const [index, range] of ranges.entries()) {
    if (range.start > cursor) {
      parts.push(text.slice(cursor, range.start));
    }
    parts.push(
      <mark
        key={`${range.start}-${range.end}`}
        className={index === activeIndex ? `${className} ${FIND_CURRENT_CLASS}` : className}
      >
        {text.slice(range.start, range.end)}
      </mark>,
    );
    cursor = range.end;
  }
  if (cursor < text.length) {
    parts.push(text.slice(cursor));
  }
  return parts;
}

export const ResItem: React.FC<ResItemProps> = React.memo(
  ({
    res,
    expandedImageUrls,
    inlineImageWidths,
    onResizeImage,
    onToggleImage,
    onOpenDetachedImage,
    idPos,
    idCount,
    repCount,
    miniAa,
    compact = false,
    messageProtocol,
    onIdClick,
    onRepClick,
    onOpenRootReplyTree,
    onUrlClick,
    onUrlContextMenu,
    onAnchorClick,
    onAnchorHover,
    onAnchorLeave,
    onContextMenu,
    onReplyPreviewClick,
    isOwn,
    isReplyToOwn,
    isImageBlurred,
    imageBlurRadius,
    ngResNums,
    resMap,
    threadUrl,
    searchHighlight,
    animateEntry = false,
    onEntryDisplayed,
    ngRevealed,
    onNgRevealedChange,
    findQuery = "",
    findOptions,
    findActiveField,
    findActiveOccurrence = -1,
  }) => {
    const { window: viewWindow } = useViewSurface();
    const longPress = useResLongPress();
    const { save } = useImageSave();
    const saveImage = useCallback((url: string) => void save([url]), [save]);
    const isNgTemporarilyDisabled = useIsNgTemporarilyDisabled();
    // collapseルールに一致したレスは全体設定より優先して折りたたむため、レスごとに解決する。
    const ngDisplayMode = resolveNgDisplayMode(useNgDisplayMode(), res.ng);
    // res.ng はサービス層がNGワード照合した結果を格納するフィールド。
    // 古いビューは class[] の "ng" 要素で判定していたが、new viewでは res.ng を優先チェックする。
    // 一時解除中はデータ自体を消さずに表示判定だけをオフにして、復帰時の再評価コストを避ける。
    const isNgMatched = res.ng != null || res.class?.includes("ng");
    const isNgActive = !isNgTemporarilyDisabled && isNgMatched;
    const isNgHighlighted = isNgMatched && ngDisplayMode === "highlight-ng";
    // 変更理由: レス一覧は表示範囲外のレスを外すため、レス自身の state だけで持つと、
    // スクロールで外れて戻ったときに「表示」した内容が折りたたみへ戻る。親が持つ値があれば優先する。
    const [localNgRevealed, setLocalNgRevealed] = useState(false);
    const isNgRevealed = ngRevealed ?? localNgRevealed;
    const setIsNgRevealed = useCallback(
      (revealed: boolean) => {
        if (onNgRevealedChange) onNgRevealedChange(res.num, revealed);
        else setLocalNgRevealed(revealed);
      },
      [onNgRevealedChange, res.num],
    );
    useEffect(() => {
      if (ngDisplayMode !== "soft-ng" && isNgRevealed) {
        // soft-ng以外へ切り替えた後にsoft-ngへ戻した際、本文を自動再表示しない。
        setIsNgRevealed(false);
      }
    }, [isNgRevealed, ngDisplayMode, setIsNgRevealed]);
    const isEntryAnimated =
      animateEntry &&
      !(
        isNgActive &&
        (ngDisplayMode === "hard-ng" || (ngDisplayMode === "soft-ng" && !isNgRevealed))
      );
    useEffect(() => {
      // NGのプレースホルダーには入場動作がないため、描画確定時点で表示済みにする。
      if (animateEntry && !isEntryAnimated) onEntryDisplayed?.(res.num);
    }, [animateEntry, isEntryAnimated, onEntryDisplayed, res.num]);
    const decoded = useMemo(() => decodeResponseHtml(res, messageProtocol), [messageProtocol, res]);
    // 検索判定と同じ語を表示層へ渡し、本文・名前・IDのどこでレスが一致したかを追えるようにする。
    // 本文と名前のHTMLはテキストノードだけを変換し、リンクやアンカーの操作対象を保つ。
    const highlightedNameHtml = useMemo(() => {
      const searched = searchHighlight?.name
        ? highlightMatcherMatches(decoded.nameHtml, searchHighlight.name)
        : decoded.nameHtml;
      // ページ内検索の一致は検索フィルタの強調に重ねて付け、どちらの一致も見えるようにする。
      return highlightSearchMatches(searched, findQuery, {
        className: FIND_MATCH_CLASS,
        activeIndex: findActiveField === "name" ? findActiveOccurrence : -1,
        activeClassName: FIND_CURRENT_CLASS,
        searchOptions: findOptions,
      });
    }, [
      decoded.nameHtml,
      findActiveField,
      findActiveOccurrence,
      findOptions,
      findQuery,
      searchHighlight,
    ]);
    const findMatcher = useMemo(
      () => compileSearch(findQuery, findOptions).matcher,
      [findOptions, findQuery],
    );
    // React 19 は同じ名前HTMLでも wrapper object が毎回変わると innerHTML を再代入する。
    // 本文更新時に名前欄を選択している場合も、Text nodeを置換せず選択範囲を維持する。
    const nameMarkup = useMemo(() => ({ __html: highlightedNameHtml }), [highlightedNameHtml]);
    const urls = useMemo(() => extractUrlsFromMessage(decoded.messageHtml), [decoded.messageHtml]);
    const resolvedMedia = useImgurAlbumMedia(decoded.messageHtml, urls, threadUrl);
    const imageUrls = useMemo(() => urls.filter((url) => toViewerImageUrl(url) != null), [urls]);
    const replyHeat = getReplyHeatLevel(repCount);
    // 返信先の要約は返信先レスの内容に依存するため、本文とスレッド索引が変わったときだけ作り直す。
    const replyPreview = useMemo(
      () => (resMap ? buildReplyPreview(res, resMap) : null),
      [res, resMap],
    );
    // 変更理由: コンパクト表示では左カラムの幅を節約するため既定の名前を省く。
    // 検索で名前が一致したレスは、どこが一致したか追えるよう名前を残す。
    const showName =
      !compact ||
      !isDefaultResName(decoded.nameHtml) ||
      searchHighlight?.name != null ||
      findQuery !== "";
    // 変更理由: コンパクト表示では返信先を要約の1行で示すため、本文先頭の同じ返信先のアンカー行は省く。
    const bodyHtml = useMemo(
      () =>
        compact && replyPreview
          ? stripLeadingReplyAnchor(resolvedMedia.messageHtml, replyPreview.num)
          : resolvedMedia.messageHtml,
      [compact, replyPreview, resolvedMedia.messageHtml],
    );
    // 強調レベル名をそのままクラス名に使い、段階を足しても本文とポップアップの対応を崩さない。
    const resNumClassName = replyHeat === "none" ? "res__num" : `res__num res__num--${replyHeat}`;
    const repClassName = `res__rep res__rep--${replyHeat === "none" ? "link" : replyHeat}`;
    // 状態フラグが重なるレスでも表示色が揺れないよう、優先順位をここで一度だけ解決する。
    // NGは一時解除中でも最も強い注意状態として残し、次に自分、最後に自分宛て返信を採用する。
    // 既存の個別フラグ用クラスは互換性のため残し、色と行インジケーターは解決済みクラスで統一する。
    const responseState = isNgMatched ? "ng" : isOwn ? "own" : isReplyToOwn ? "reply-to-own" : null;
    const responseStateClassName = responseState ? `res--state-${responseState}` : "";
    const nameStateClassName = responseState ? `res__name--state-${responseState}` : "";
    const articleClassName = [
      "res",
      animateEntry ? "res--live-chat-enter" : "",
      miniAa ? "res--aa" : "",
      compact ? "res--compact" : "",
      isOwn ? "res--own" : "",
      isReplyToOwn ? "res--reply-to-own" : "",
      isNgHighlighted ? "res--ng-highlight" : "",
      responseStateClassName,
    ]
      .filter(Boolean)
      .join(" ");
    const nameClassName = [
      "res__name",
      isOwn ? "res__name--own" : "",
      isReplyToOwn ? "res__name--reply-to-own" : "",
      nameStateClassName,
    ]
      .filter(Boolean)
      .join(" ");

    // 日時や返信数を左にまとめ、IDは右端で探せるようにする。
    // 変更理由: コンパクト表示の左カラムは番号と時刻でほぼ埋まり、バッジや返信数まで置くと
    // 折り返して行が高くなる。そのため、ID・バッジ・返信数は本文側の右上へまとめる。
    const idElement = res.id && (
      <span
        className={`res__id${
          idCount >= 5 ? " res__id--freq" : idCount >= 2 ? " res__id--link" : ""
        }`}
        // IDは出現数に応じて連続色にして、少数/中間/多投稿の密度差を一目で判別しやすくする。
        style={{ color: getIdHeatColor(idCount) }}
        onClick={(e) => {
          e.stopPropagation();
          onIdClick(res.id!, e);
        }}
      >
        {/* 単発は表示中の文字を増やさず、取得済みレス全体の件数から示す。 */}
        {idCount === 1 ? (
          <span
            className="res__id-single"
            role="img"
            aria-label="単発ID"
            title="単発ID（取得済みレスで1回）"
          />
        ) : null}
        {/* IDは文字だけなので強調を重ねられない。ページ内検索中はその一致を優先して見せる。 */}
        {findMatcher
          ? renderHighlightedText(
              res.id,
              findMatcher,
              FIND_MATCH_CLASS,
              findActiveField === "id" ? findActiveOccurrence : -1,
            )
          : renderHighlightedText(res.id, searchHighlight?.id ?? null)}
        {idCount >= 2 && `(${idPos}/${idCount})`}
      </span>
    );

    const isStarter = isThreadStarter(res, resMap?.get(1));
    const badges = (
      <>
        {isStarter ? <span className="res__badge res__badge--starter">スレ主</span> : null}
        {isOwn ? <span className="res__badge res__badge--own">自分</span> : null}
        {isReplyToOwn ? <span className="res__badge res__badge--reply-to-own">返信</span> : null}
        {isNgMatched ? <NgBadge result={res.ng} /> : null}
        {isNgActive && ngDisplayMode === "soft-ng" && isNgRevealed ? (
          <button
            type="button"
            className="res__ng-hide"
            aria-label={`レス${res.num}をNG表示に戻す`}
            onClick={(event) => {
              event.stopPropagation();
              // NG判定とレスデータは保持したまま表示状態だけ戻すことで、再表示時の情報を保つ。
              setIsNgRevealed(false);
            }}
          >
            再非表示
          </button>
        ) : null}
      </>
    );
    const replyCountElement = repCount > 0 && (
      <span
        className={repClassName}
        onClick={(e) => {
          e.stopPropagation();
          onRepClick(res.num, e);
        }}
        onContextMenu={(e) => {
          // 右クリックはツリーではなく、そのレスへの直接返信だけを開く操作として扱う。
          e.preventDefault();
          e.stopPropagation();
          onRepClick(res.num, e);
        }}
      >
        返信({repCount})
      </span>
    );

    if (isNgActive && ngDisplayMode === "hard-ng") {
      // hard-ngではレス要素自体を描画せず、本文・ポップアップへの偶発的な露出を防ぐ。
      return null;
    }

    if (isNgActive && ngDisplayMode === "soft-ng" && !isNgRevealed) {
      return (
        <NgResponsePlaceholder
          responseNumber={res.num}
          result={res.ng}
          responseStateClassName={responseStateClassName}
          onReveal={() => setIsNgRevealed(true)}
          onContextMenu={(event) => onContextMenu(event, res)}
        />
      );
    }

    return (
      <article
        {...longPress}
        data-res-num={res.num}
        className={articleClassName}
        onClick={(event) => {
          if (!shouldOpenReplyTreeOnTap(event, res.message, repCount)) return;
          event.stopPropagation();
          onOpenRootReplyTree?.(res.num, event);
        }}
        onAnimationEnd={(event) => {
          // 本文内のメディア等のアニメーションでは返信数を進めず、レス自身の入場完了だけを通知する。
          if (
            isEntryAnimated &&
            event.target === event.currentTarget &&
            event.animationName === "live-chat-enter"
          ) {
            onEntryDisplayed?.(res.num);
          }
        }}
        onContextMenu={(e) => {
          const target = getEventTargetElement(e.target, viewWindow);
          if (
            !target?.closest("a.anchor_id") &&
            target?.closest("a, .res__link, .res__thumb, .res__media-embed")
          ) {
            // 本文中のIDはヘッダーと同じレスメニューへ渡し、他のリンクや画像は専用の動作に任せる。
            return;
          }
          onContextMenu(e, res);
        }}
      >
        <header className="res__header">
          <span className={resNumClassName}>{res.num}</span>
          {showName ? (
            <span className={nameClassName} dangerouslySetInnerHTML={nameMarkup} />
          ) : null}
          {compact ? null : badges}
          <ResDate rawDate={res.date ?? res.other ?? ""} timeOnly={compact} />
          {compact ? null : replyCountElement}
          {compact ? null : idElement}
        </header>
        <ResMain
          compact={compact}
          meta={
            compact &&
            (isStarter ||
              isOwn ||
              isReplyToOwn ||
              isNgMatched ||
              idElement ||
              replyCountElement) ? (
              <div className="res__main-meta">
                {badges}
                {/* 右端に置くと、返信がないレスでも場所を空けないとIDがそろわず本文が狭くなるため、IDの左に置く。 */}
                {replyCountElement}
                {idElement}
              </div>
            ) : null
          }
          lead={
            replyPreview ? (
              <ResReplyPreview
                preview={replyPreview}
                onClick={(resNum, event) =>
                  // ポップアップを開く処理がない呼び出し元では、従来どおり返信先へ移動する。
                  onReplyPreviewClick ? onReplyPreviewClick(resNum, event) : onAnchorClick(resNum)
                }
                onContextMenu={onContextMenu}
              />
            ) : null
          }
        >
          <ResBody
            messageHtml={bodyHtml}
            imageUrls={onToggleImage ? imageUrls : undefined}
            onSaveImage={onToggleImage ? saveImage : undefined}
            searchHighlight={searchHighlight}
            findQuery={findQuery}
            findOptions={findOptions}
            findActiveOccurrence={findActiveField === "body" ? findActiveOccurrence : -1}
            anchorPreviewDepth={0}
            ngResNums={ngResNums}
            resMap={resMap}
            onUrlClick={(url, button, mode) => onUrlClick(url, undefined, button, mode)}
            onUrlContextMenu={(url, e, mode) => onUrlContextMenu(url, e, mode)}
            onIdLinkClick={onIdClick}
            onAnchorClick={onAnchorClick}
            onAnchorHover={onAnchorHover}
            onAnchorLeave={onAnchorLeave}
          />
          <ResMediaGallery
            urls={resolvedMedia.urls}
            expandedImageUrls={expandedImageUrls}
            inlineImageWidths={inlineImageWidths}
            onResizeImage={onResizeImage}
            onToggleImage={onToggleImage}
            onOpenDetachedImage={onOpenDetachedImage}
            onUrlClick={onUrlClick}
            isBlurred={isImageBlurred}
            imageBlurRadius={imageBlurRadius}
            imageBlurReasons={res.imageBlurReasons}
          />
        </ResMain>
      </article>
    );
  },
);
ResItem.displayName = "ResItem";

/**
 * コンパクト表示では、番号と時刻の左カラムの右に本文側をまとめ、バッジ・返信数・IDを本文の右上へ回り込ませる。
 * 返信先の要約があるときは、そのための行を増やさないよう、要約と同じ行の右端に置く。
 * 通常表示では包まず、従来のDOMのままにする。
 */
const ResMain: React.FC<{
  compact: boolean;
  /** コンパクト表示で本文の右上に置く、バッジ・返信数・ID。 */
  meta: React.ReactNode;
  /** 本文の上に置く返信先の要約。 */
  lead: React.ReactNode;
  children: React.ReactNode;
}> = ({ compact, meta, lead, children }) => {
  if (!compact) {
    return (
      <>
        {lead}
        {children}
      </>
    );
  }
  return (
    <div className="res__main">
      {lead ? (
        <div className="res__main-lead">
          {lead}
          {meta}
        </div>
      ) : (
        meta
      )}
      {children}
    </div>
  );
};
// --- 個別レス表示 ---

export interface ResItemProps {
  /** ライブチャットの新着だけに入場動作を付け、既存の本文・NG処理を共用する。 */
  animateEntry?: boolean;
  /** ライブチャットの入場完了を返信数などの表示へ反映する。 */
  onEntryDisplayed?: (responseNum: number) => void;
  res: IRes;
  expandedImageUrls?: ReadonlySet<string>;
  inlineImageWidths?: ReadonlyMap<string, number>;
  onResizeImage?: (url: string, width: number) => void;
  onToggleImage?: (url: string) => void;
  onOpenDetachedImage?: (url: string, images: string[], saveImages: string[]) => void;
  idPos: number;
  idCount: number;
  repCount: number;
  miniAa: boolean;
  /** コンパクト表示。返信先の要約を1行にし、本文先頭の返信先アンカー行を省く。 */
  compact?: boolean;
  messageProtocol: string;
  onIdClick: (id: string, e: React.MouseEvent) => void;
  onRepClick: (resNum: number, e: React.MouseEvent) => void;
  onOpenRootReplyTree?: (resNum: number, e: React.MouseEvent) => void;
  /** url: クリックされたURL, resImages: 同レス内の全画像URL（ビューア前後移動用、省略可） */
  onUrlClick: UrlClickHandler;
  onUrlContextMenu: UrlContextMenuHandler;
  onAnchorClick: (resNum: number) => void;
  onAnchorHover: (targets: number[], anchorRect: DOMRect, label: string, depth: number) => void;
  onAnchorLeave: (fromDepth: number) => void;
  onContextMenu: (e: React.MouseEvent, res: IRes) => void;
  /** 返信先プレビューのクリック。返信先レスのポップアップを開く。 */
  onReplyPreviewClick?: (resNum: number, e: React.MouseEvent) => void;
  isOwn: boolean;
  isReplyToOwn: boolean;
  isImageBlurred: boolean;
  imageBlurRadius: number;
  ngResNums?: ReadonlySet<number>;
  /** 本文アンカーの欠損判定をスレッド全体のレス索引と揃える。 */
  resMap?: ReadonlyMap<number, IRes>;
  /** アルバムAPIの失敗抑止をスレッド単位で分離するためのキー */
  threadUrl?: string;
  /** スレフィルタの検索語から作った、欄ごとの強調用の判定器。 */
  searchHighlight?: ThreadHighlightMatchers;
  /** ページ内検索（Ctrl+F）の検索語。一致箇所を検索フィルタとは別の色で強調する。 */
  findQuery?: string;
  findOptions?: SearchOptions;
  /** 現在の一致がこのレスにあるとき、その欄と欄の中で何番目の一致か。 */
  findActiveField?: ThreadFindField;
  findActiveOccurrence?: number;
  /** ソフトNGのレスを「表示」しているか。省略するとレス自身が覚える。 */
  ngRevealed?: boolean;
  onNgRevealedChange?: (resNum: number, revealed: boolean) => void;
}
