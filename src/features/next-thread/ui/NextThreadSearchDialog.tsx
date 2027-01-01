import React, { useEffect, useRef, useState } from "react";
import {
  readBookmarkStatus,
  useBookmarkRevision,
} from "src/features/bookmark/browser/use-bookmark-revision";
import type { NextThreadSearchState } from "src/features/next-thread/browser/use-next-thread-search";
import type {
  NextThreadEvidence,
  ThreadSearchCandidate,
} from "src/features/next-thread/domain/next-thread-search";
import { useThreadTitleNgDialog } from "src/features/ng/browser/use-thread-title-ng-dialog";
import { ThreadTitleNgDialog } from "src/features/ng/ui/ThreadTitleNgDialog";
import { createThreadContextMenuItems } from "src/features/thread/ui/thread-context-menu-items";
import { runCommandRequest } from "src/view/browser/commands/command-runtime";
import { useToast } from "src/view/browser/hooks/use-toast";
import { useViewSurface } from "src/view/browser/hooks/use-view-surface";
import { tabActions } from "src/view/browser/state/tabs/tab-store-actions";
import { useTabDispatch } from "src/view/browser/state/tabs/use-tab-store";
import { ContextMenu } from "src/view/browser/ui/ContextMenu";
import { Dialog } from "src/view/browser/ui/Dialog";
import { Spinner } from "src/view/browser/ui/Spinner";

interface NextThreadSearchDialogProps {
  state: NextThreadSearchState;
  onClose: () => void;
  onSelect: (candidate: ThreadSearchCandidate) => void;
  autoMoveCountdown?: number | null;
  /** 自動移動の確認で、次スレと本流スレのどちらへ移るか。 */
  autoMoveKind?: "next" | "mainstream";
}

const EVIDENCE_LABELS: Partial<Record<NextThreadEvidence, string>> = {
  "explicit-link": "本文リンク",
  "exact-adjacent-number": "連番",
  "exact-next-number": "次番号",
  // 類似度が低くても番組一覧の末尾から継続すると判定した理由を、候補の比較時に示す。
  "program-title-continuation": "番組の継続",
  // 番号が消えた短縮タイトルも、元の話題を保持していることを候補の根拠として表示する。
  "short-title-continuation": "題名の短縮",
  "nearby-next-number": "近い番号",
  "same-base-title": "同系統タイトル",
  "near-title": "近いタイトル",
  "same-title": "同じタイトル",
  "similar-title": "類似タイトル",
  "newer-thread": "新しいスレ",
  "active-thread": "稼働中",
};

function getEvidenceLabels(candidate: ThreadSearchCandidate): string[] {
  return (candidate.reasons ?? [])
    .map((reason) => EVIDENCE_LABELS[reason])
    .filter((label): label is string => label != null);
}

function formatSimilarity(similarity: number): string {
  return String(Math.round(similarity * 100)) + "%";
}

export const NextThreadSearchDialog: React.FC<NextThreadSearchDialogProps> = ({
  state,
  onClose,
  onSelect,
  autoMoveCountdown = null,
  autoMoveKind = "next",
}) => {
  const [portalContainer, setPortalContainer] = useState<HTMLElement | null>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const firstCandidateRef = useRef<HTMLButtonElement>(null);
  const dispatch = useTabDispatch();
  const surface = useViewSurface();
  const toast = useToast();
  const bookmarkRevision = useBookmarkRevision();
  const titleNgDialog = useThreadTitleNgDialog({ toast, logLabel: "NextThreadSearchDialog" });
  const [menu, setMenu] = useState<{
    x: number;
    y: number;
    candidate: ThreadSearchCandidate;
  } | null>(null);
  const isAutoMovePrompt = autoMoveCountdown != null;
  const isMainstreamPrompt = isAutoMovePrompt && autoMoveKind === "mainstream";
  const isOpen = state.status !== "idle" || isAutoMovePrompt;
  const isSearching = state.status === "searching";
  const isReady = state.status === "ready";
  const isError = state.status === "error";
  const isRelatedSearch = state.searchType === "related";
  // スレ一覧と同じメニューを使い、ブックマークの外部更新も表示へ反映する。
  void bookmarkRevision;
  const menuItems = menu
    ? createThreadContextMenuItems({
        target: menu.candidate.thread,
        isBookmarked: readBookmarkStatus(menu.candidate.thread.url),
        onRegisterTitleNg: () => titleNgDialog.open(menu.candidate.thread),
        runCommand: (request) => {
          void runCommandRequest(request, { surface, toast });
        },
      })
    : [];

  useEffect(() => {
    if (!isOpen) setMenu(null);
  }, [isOpen]);

  useEffect(() => {
    // テーマトークンは `.browser-shell[data-theme]` にスコープされるため、
    // body直下のPortalではダークテーマのsurface/textを継承できない。
    // 変更理由: 本窓のdocumentから探すと、別窓のタブで検索してもダイアログが本窓に開くため、
    // 表示中の窓のshellを使う。
    setPortalContainer(surface.document.querySelector<HTMLElement>(".browser-shell"));
  }, [surface.document]);

  useEffect(() => {
    if (isOpen && isReady && state.candidates.length > 0) {
      // 検索中に開いた場合も、候補が揃った時点で閉じるボタンではなく先頭候補へ移す。
      firstCandidateRef.current?.focus();
    }
  }, [isOpen, isReady, state.candidates]);

  return (
    <Dialog.Root
      open={isOpen}
      onOpenChange={(open) => {
        if (!open) {
          onClose();
        }
      }}
    >
      <Dialog.Portal container={portalContainer ?? surface.document.body}>
        <Dialog.Overlay className="browser-dialog-overlay" />
        <Dialog.Content
          ref={contentRef}
          className="browser-dialog-content next-thread-search-dialog__content"
          onOpenAutoFocus={(event) => {
            // 初期フォーカスを操作の主目的であるスレ候補へ置き、候補待ち中はダイアログ内に留める。
            event.preventDefault();
            (firstCandidateRef.current ?? contentRef.current)?.focus();
          }}
          tabIndex={-1}
        >
          <Dialog.Title className="browser-dialog-title">
            {isMainstreamPrompt
              ? "勢いのある本流スレが見つかりました"
              : isAutoMovePrompt
                ? "次スレ候補が見つかりました"
                : isRelatedSearch
                  ? "関連スレを検索"
                  : "次スレ候補を検索"}
          </Dialog.Title>
          <Dialog.Description className="browser-dialog-description">
            {isAutoMovePrompt ? (
              <>
                {/* 候補を主役にするため、短いカウントは大きな状態パネルを使わず案内文に収める。 */}
                あと{" "}
                <strong className="next-thread-search-dialog__countdown">
                  {autoMoveCountdown}秒
                </strong>
                {isMainstreamPrompt
                  ? "で本流スレへ自動移動します。キャンセルするとこのスレに留まります。"
                  : "で1番目の候補へ自動移動します。候補を選ぶとすぐに移動します。"}
              </>
            ) : (
              <>
                「{state.sourceThread?.title ?? "現在のスレ"}」を基準に、
                {isRelatedSearch
                  ? "タイトルや話題が関連するスレと次スレ候補"
                  : "積極判定の次スレ候補"}
                を表示します
              </>
            )}
          </Dialog.Description>

          {isSearching ? (
            <div className="next-thread-search-dialog__status" role="status">
              <Spinner
                size="sm"
                aria-label={isRelatedSearch ? "関連スレを検索中" : "次スレ候補を検索中"}
              />
              <span>板のスレ一覧を検索中...</span>
            </div>
          ) : null}

          {isError ? (
            <p className="next-thread-search-dialog__error" role="alert">
              {state.error}
            </p>
          ) : null}

          {isReady && state.candidates.length > 0 ? (
            <ol
              className="next-thread-search-dialog__candidate-list"
              aria-label={
                isMainstreamPrompt
                  ? "本流スレ候補一覧"
                  : isRelatedSearch
                    ? "関連スレ・次スレ候補一覧"
                    : "次スレ候補一覧"
              }
            >
              {state.candidates.map((candidate, index) => {
                const evidenceLabels = getEvidenceLabels(candidate);
                return (
                  <li key={candidate.thread.url}>
                    <button
                      ref={index === 0 ? firstCandidateRef : undefined}
                      type="button"
                      className="next-thread-search-dialog__candidate"
                      onClick={() => onSelect(candidate)}
                      onAuxClick={(event) => {
                        if (event.button !== 1) return;
                        event.preventDefault();
                        // 元の候補一覧とタブを保ち、スレ一覧と同じ背景タブとして開く。
                        dispatch(
                          tabActions.openInNewTab(
                            {
                              type: "thread",
                              title: candidate.thread.title,
                              threadUrl: candidate.thread.url,
                            },
                            { background: true },
                          ),
                        );
                      }}
                      onContextMenu={(event) => {
                        event.preventDefault();
                        setMenu({ x: event.clientX, y: event.clientY, candidate });
                      }}
                      aria-label={candidate.thread.title + "へ移動"}
                    >
                      <span className="next-thread-search-dialog__rank">{index + 1}</span>
                      <span className="next-thread-search-dialog__candidate-body">
                        <span className="next-thread-search-dialog__candidate-title">
                          {candidate.thread.title}
                        </span>
                        <span className="next-thread-search-dialog__candidate-meta">
                          {candidate.thread.resCount.toLocaleString("ja-JP")}レス ・ 一致度{" "}
                          {formatSimilarity(candidate.similarity)}
                          {candidate.score != null ? (
                            <>
                              {" ・ スコア "}
                              <span className="next-thread-search-dialog__candidate-score">
                                {Math.round(candidate.score)}
                              </span>
                            </>
                          ) : null}
                        </span>
                        {evidenceLabels.length > 0 ? (
                          <span className="next-thread-search-dialog__candidate-evidence">
                            {evidenceLabels.join(" / ")}
                          </span>
                        ) : null}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ol>
          ) : null}

          {isReady && state.candidates.length === 0 ? (
            <div className="next-thread-search-dialog__status">
              <span>
                {isRelatedSearch
                  ? "関連スレも次スレ候補も見つかりませんでした。"
                  : "次スレ候補は見つかりませんでした。"}
              </span>
              {state.boardMessage ? <span>{state.boardMessage}</span> : null}
            </div>
          ) : null}

          <div className="next-thread-search-dialog__actions">
            <button
              type="button"
              className="browser-button"
              data-variant="subtle"
              onClick={onClose}
            >
              {isAutoMovePrompt ? "自動移動をキャンセル" : "閉じる"}
            </button>
          </div>
          {menu && (
            <ContextMenu
              x={menu.x}
              y={menu.y}
              items={menuItems}
              onClose={() => setMenu(null)}
              portal
              portalContainer={portalContainer}
              // 通常のメニューはダイアログより奥の層なので、同じ層へ上げて後から描画される分だけ手前に出す。
              zIndex="var(--sys-z-dialog)"
            />
          )}
          <ThreadTitleNgDialog controller={titleNgDialog} />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
};
