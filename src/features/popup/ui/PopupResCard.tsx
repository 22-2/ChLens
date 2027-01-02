import React, { useMemo, useState } from "react";
import { extractUrlsFromMessage } from "src/core/util/url-media";
import { useImgurAlbumMedia } from "src/features/media/application/imgur-album";
import { ResMediaGallery } from "src/features/media/ui/ResMediaGallery";
import {
  useIsNgTemporarilyDisabled,
  useNgDisplayMode,
} from "src/features/ng/browser/use-ng-status";
import { NgBadge } from "src/features/ng/ui/NgBadge";
import { usePopupResCardShared } from "src/features/popup/browser/popup-res-card-context";
import { useIsRepeatedReply } from "src/features/popup/browser/repeated-reply-context";
import { ResBody } from "src/features/thread/ui/ResBody";
import type { IRes } from "src/service-container";
import { ResDate } from "src/view/browser/components/ResDate";
import { useResLongPress } from "src/view/browser/hooks/use-res-long-press";
import { useViewSurface } from "src/view/browser/hooks/use-view-surface";
import { getEventTargetElement } from "src/view/browser/utils/dom";
import { getIdHeatColor } from "src/view/browser/utils/id-heat";
import { resolveNgDisplayMode } from "src/view/browser/utils/ng-display-mode";
import { getReplyHeatLevel } from "src/view/browser/utils/reply-heat";
import { shouldOpenReplyTreeOnTap } from "src/view/browser/utils/reply-tap";
import { decodeResponseHtml } from "src/view/browser/utils/response-format";
import { isThreadStarter } from "src/view/browser/utils/thread-starter";

export const PopupResCard: React.FC<StaticResCardProps> = React.memo(
  ({
    res,
    anchorPreviewDepth,
    repIndex,
    disableRepClick,
    isHighlighted,
    isFocused,
    showNgContent = false,
  }) => {
    const {
      messageProtocol,
      idIndex,
      resMap,
      threadKey,
      blurredResNums,
      ngResNums,
      ownResNums,
      replyToOwnResNums,
      onUrlClick,
      onUrlContextMenu,
      onLinkMiddleClickStart,
      onIdLinkClick,
      onRepClick,
      onOpenRootReplyTree,
      resolveReplyTreeRoot,
      displayedTreeRootResNum,
      onAnchorClick,
      onAnchorHover,
      onAnchorLeave,
      onContextMenu,
    } = usePopupResCardShared();
    const isOwn = ownResNums?.has(res.num);
    const isReplyToOwn = replyToOwnResNums?.has(res.num);
    const { window: viewWindow } = useViewSurface();
    const longPress = useResLongPress();
    const isNgTemporarilyDisabled = useIsNgTemporarilyDisabled();
    // ResItemと同じく、collapseルールの折りたたみを全体設定より優先する。
    const ngDisplayMode = resolveNgDisplayMode(useNgDisplayMode(), res.ng);
    const decoded = useMemo(() => decodeResponseHtml(res, messageProtocol), [messageProtocol, res]);
    // ポップアップも自動更新中の親再描画に巻き込まれるため、同じHTMLの再代入を避けて
    // 選択中のText nodeを維持する。
    const nameMarkup = useMemo(() => ({ __html: decoded.nameHtml }), [decoded.nameHtml]);
    const urls = useMemo(() => extractUrlsFromMessage(decoded.messageHtml), [decoded.messageHtml]);
    const resolvedMedia = useImgurAlbumMedia(decoded.messageHtml, urls, threadKey);
    const treeRootResNum = useMemo(
      () => resolveReplyTreeRoot(res.num),
      [resolveReplyTreeRoot, res.num],
    );
    const showOpenRootReplyTree = canOpenRootReplyTree(
      res.num,
      treeRootResNum,
      displayedTreeRootResNum,
    );

    // repIndex が渡された場合のみ返信数を表示する
    const repCount = repIndex?.get(res.num)?.size ?? 0;
    const replyHeat = getReplyHeatLevel(repCount);
    // 強調レベル名をそのままクラス名に使い、段階を足しても本文とポップアップの対応を崩さない。
    const resNumClassName = replyHeat === "none" ? "res__num" : `res__num res__num--${replyHeat}`;
    const repClassName = `res__rep res__rep--${replyHeat === "none" ? "link" : replyHeat}`;
    // idIndex が渡された場合のみ同一IDのレス数を表示してクリック可能にする
    const isRepeatedReply = useIsRepeatedReply(res.num);
    const sameIdResNums = res.id ? idIndex?.get(res.id) : undefined;
    const idCount = sameIdResNums?.size ?? 0;
    // 本文と同じ「何番目/件数」で表示する。索引はレスの登場順に追加されるため、集合内の順番がそのまま何番目かになる。
    const idPos = sameIdResNums ? [...sameIdResNums].indexOf(res.num) + 1 : 0;

    // NG 判定は ResItem と同じロジック
    const isNgMatched = res.ng != null || res.class?.includes("ng");
    const isNgActive = !isNgTemporarilyDisabled && isNgMatched;
    const isNgHighlighted = isNgMatched && ngDisplayMode === "highlight-ng";
    const [isNgRevealed, setIsNgRevealed] = useState(false);
    const canRevealNg = ngDisplayMode === "soft-ng";
    const isHardNg = isNgActive && ngDisplayMode === "hard-ng";
    // 画像が理由のNGは、画像そのものが見たくない対象なので、かざしただけでは見せずにぼかしておく。
    const isImageBlurred =
      blurredResNums?.has(res.num) ||
      (showNgContent && isNgActive && res.ng?.type === "SimilarImage");
    // 表示方式の変更後に以前の一時表示を引き継がず、各方式のNG方針を保つ。
    // 描画中に state を直すのは、effect で直すと一度古い表示が描かれるため。条件が偽になるので再描画は一度で終わる。
    if (!canRevealNg && isNgRevealed) {
      setIsNgRevealed(false);
    }
    if (isHardNg && !showNgContent) {
      // 通常レスと同じhard-ngを適用し、ポップアップだけから本文を覗けないようにする。
      return null;
    }
    if (isNgActive && canRevealNg && !isNgRevealed && !showNgContent) {
      return (
        <article
          className="res res--ng-placeholder"
          role="button"
          aria-label="クリックして内容を表示"
          tabIndex={0}
          onClick={() => setIsNgRevealed(true)}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              setIsNgRevealed(true);
            }
          }}
        >
          <header className="res__header">
            <span className={resNumClassName}>{res.num}</span>
            <NgBadge result={res.ng} />
          </header>
          <div className="res__ng-reveal">クリックして内容を表示</div>
        </article>
      );
    }

    return (
      <article
        {...longPress}
        className={[
          "res",
          isHighlighted ? "res--highlighted-persistent" : "",
          isFocused ? "res--highlighted-soft" : "",
          isNgHighlighted ? "res--ng-highlight" : "",
        ]
          .filter(Boolean)
          .join(" ")}
        onClick={(event) => {
          // 表示中のツリーと同じ起点なら、同じ内容を重ねて開かない。
          // 完全非表示のレスは返信ツリーに含まれず、開いても中身が空になる。
          if (
            isHardNg ||
            displayedTreeRootResNum === treeRootResNum ||
            !shouldOpenReplyTreeOnTap(event, res.message, repCount)
          )
            return;
          event.stopPropagation();
          onOpenRootReplyTree(res.num, event);
        }}
        onContextMenu={(e) => {
          if (!onContextMenu) return;
          const target = getEventTargetElement(e.target, viewWindow);
          if (
            !target?.closest("a.anchor_id") &&
            target?.closest("a, .res__thumb, .res__media-embed")
          ) {
            // 本文中のIDもヘッダーと同じレスメニューへ渡し、他のリンクや画像は専用の動作に任せる。
            return;
          }
          e.preventDefault();
          onContextMenu(e, res);
        }}
      >
        <header className="res__header">
          <span className={resNumClassName}>{res.num}</span>
          <span className="res__name" dangerouslySetInnerHTML={nameMarkup} />
          {/* 変更理由: ポップアップにも同じスレッドの返信関係を渡し、本文表示との認識を揃える。 */}
          {isThreadStarter(res, resMap?.get(1)) ? (
            <span className="res__badge res__badge--starter">スレ主</span>
          ) : null}
          {isOwn ? <span className="res__badge res__badge--own">自分</span> : null}
          {isReplyToOwn ? <span className="res__badge res__badge--reply-to-own">返信</span> : null}
          {isNgMatched ? <NgBadge result={res.ng} /> : null}
          {isNgActive && canRevealNg && isNgRevealed ? (
            <button
              type="button"
              className="res__ng-hide"
              aria-label={`レス${res.num}をNG表示に戻す`}
              onClick={(event) => {
                event.stopPropagation();
                // NG判定は変更せず、ポップアップ内の一時表示だけをプレースホルダーへ戻す。
                setIsNgRevealed(false);
              }}
            >
              再非表示
            </button>
          ) : null}
          {res.id && (
            <span
              className={`res__id${isRepeatedReply ? " res__id--repeated-reply" : ""}${
                idCount >= 5 ? " res__id--freq" : idCount >= 2 ? " res__id--link" : ""
              }`}
              // popup側も本文と同じ色スケールを使い、ID密度の見え方を統一する。
              style={{ color: getIdHeatColor(idCount) }}
              onClick={(e) => {
                e.stopPropagation();
                onIdLinkClick(res.id!, e);
              }}
            >
              {/* スレ全体の索引がある場合だけ単発を示し、索引なしを単発と誤認しない。 */}
              {idCount === 1 ? (
                <span
                  className="res__id-single"
                  role="img"
                  aria-label="単発ID"
                  title="単発ID（取得済みレスで1回）"
                />
              ) : null}
              {/* 変更理由: アイコンだけでは意味が伝わりにくいため、「自分」「返信」と同じ
                  文字のバッジでIDの手前に示す。説明はバッジに重ねたときだけ出す。 */}
              {isRepeatedReply ? (
                <span
                  className="res__badge res__badge--repeated-reply"
                  title="このポップアップ内で同じレスに複数回返信したID"
                >
                  連投
                </span>
              ) : null}
              {res.id}
              {idCount >= 2 && `(${idPos}/${idCount})`}
            </span>
          )}
          <ResDate rawDate={res.date ?? res.other ?? ""} />
          {repCount > 0 && onRepClick && (
            <span
              className={repClassName}
              title={disableRepClick ? "右クリックで直接返信を表示" : undefined}
              onClick={(e) => {
                // 参照元レスの「返信」は同一ツリーを再帰的に開いてしまうため、
                // 返信ポップアップ内では明示的に無効化する。
                if (disableRepClick) {
                  e.stopPropagation();
                  return;
                }
                e.stopPropagation();
                onRepClick(res.num, e);
              }}
              onContextMenu={(e) => {
                // レス全体のメニューではなく、直接返信だけの表示を開く。
                e.preventDefault();
                e.stopPropagation();
                onRepClick(res.num, e);
              }}
            >
              返信({repCount})
            </span>
          )}
          {/* ポップアップの種類ではなく、押した時に開くツリーで表示を決める。 */}
          {showOpenRootReplyTree && (
            <button
              type="button"
              className="res__open-root-tree-btn"
              onClick={(e) => {
                // アンカーの葉からでも議論の起点へ辿れるよう、
                // 返信ツリーの開始レスを呼び出し元で解決してから開く。
                e.stopPropagation();
                onOpenRootReplyTree(res.num, e);
              }}
            >
              ツリー先頭から
            </button>
          )}
        </header>
        <ResBody
          messageHtml={resolvedMedia.messageHtml}
          anchorPreviewDepth={anchorPreviewDepth}
          ngResNums={ngResNums}
          resMap={resMap}
          onUrlClick={(url, button, mode) => onUrlClick(url, undefined, button, mode)}
          onUrlContextMenu={(url, e, mode) => onUrlContextMenu(url, e, mode)}
          onMiddleClickStart={onLinkMiddleClickStart}
          onIdLinkClick={onIdLinkClick}
          onAnchorClick={onAnchorClick}
          onAnchorHover={onAnchorHover}
          onAnchorLeave={onAnchorLeave}
        />
        <ResMediaGallery
          urls={resolvedMedia.urls}
          onUrlClick={onUrlClick}
          onMiddleClickStart={onLinkMiddleClickStart}
          openOnMiddleMouseDown
          isBlurred={isImageBlurred}
          imageBlurReasons={res.imageBlurReasons}
        />
      </article>
    );
  },
);
PopupResCard.displayName = "PopupResCard";

/**
 * 「ツリー先頭から」を押して、今見ているものと違うツリーが開くときだけ表示する。
 * - 起点が自分自身なら、開くのは自分への返信ツリーで「返信(N)」と同じになる。
 * - 表示中の返信ツリーと同じ起点なら、全体がすでに見えている。
 */
function canOpenRootReplyTree(
  resNum: number,
  treeRootResNum: number,
  displayedTreeRootResNum: number | undefined,
): boolean {
  // 返信ツリーの子レスは既にツリー内に見えているため、遡る操作は参照元にだけ表示する。
  if (displayedTreeRootResNum !== undefined && resNum !== displayedTreeRootResNum) return false;
  if (treeRootResNum === resNum) return false;
  return treeRootResNum !== displayedTreeRootResNum;
}
export interface StaticResCardProps {
  res: IRes;
  anchorPreviewDepth: number;
  /** 渡された場合、ヘッダーに返信数ボタンを表示する。ツリー専用の索引を使う場合があるため、共通設定とは別に渡す。 */
  repIndex?: Map<number, Set<number>>;
  /** 参照元レスの返信を再帰的に開くのを防ぐための無効化フラグ */
  disableRepClick?: boolean;
  isHighlighted?: boolean;
  /** 操作の起点になった元レスを、参照元より薄く強調する。 */
  isFocused?: boolean;
  /** NGのレスも、NGの表示方式にかかわらず本文を表示する。 */
  showNgContent?: boolean;
}
