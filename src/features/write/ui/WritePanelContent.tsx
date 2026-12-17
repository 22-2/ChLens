import { ArrowBigUp } from "lucide-react";
import { canCreateThread } from "packages/chlib/src/index";
import React, { useCallback, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { isTauriAndroidBuild } from "src/app/platform/runtime";
import { MediaViewerContainer } from "src/features/media/ui/MediaViewerContainer";
import { useImgurUpload } from "src/features/write/browser/use-imgur-upload";
import { useWrite } from "src/features/write/browser/use-write";
import { useWriteEditorFocus } from "src/features/write/browser/use-write-editor-focus";
import { useWriteInsertRequest } from "src/features/write/browser/use-write-insert-request";
import { useWritePreSubmitWarnings } from "src/features/write/browser/use-write-pre-submit-warnings";
import {
  useWriteDraft,
  useWriteDraftActions,
  useWriteSessionControls,
  type WriteEditorPlace,
} from "src/features/write/browser/use-write-session";
import { useWriteTextareaAutosize } from "src/features/write/browser/use-write-textarea-autosize";
import { WriteAuthDialog } from "src/features/write/ui/WriteAuthDialog";
import { WriteCounter } from "src/features/write/ui/WriteCounter";
import { WriteEditorElsewhere } from "src/features/write/ui/WriteEditorElsewhere";
import { WriteImagePreviews } from "src/features/write/ui/WriteImagePreviews";
import { WriteMoreMenu } from "src/features/write/ui/WriteMoreMenu";
import { WriteSettingsDialog } from "src/features/write/ui/WriteSettingsDialog";
import { WriteWarningDialog } from "src/features/write/ui/WriteWarningDialog";
import type { IThread } from "src/service-container/interfaces";
import { OperationStatusItem } from "src/view/browser/components/OperationStatusItem";
import { useOptionalBottomPanel } from "src/view/browser/hooks/use-bottom-panel";
import { useConfigBooleanSetting } from "src/view/browser/hooks/use-config-boolean-setting";
import { useToast } from "src/view/browser/hooks/use-toast";
import { useViewSurface } from "src/view/browser/hooks/use-view-surface";
import { tabActions } from "src/view/browser/state/tabs/tab-store-actions";
import { useTabStore } from "src/view/browser/state/tabs/use-tab-store";
import { sanitizeUrlsInText } from "src/view/browser/utils/url-tracking";
import { bindWriteConfirmationFrame } from "src/view/browser/utils/write-confirmation";

const WRITE_SUBMIT_CTRL_ENTER_KEY = "write_submit_ctrl_enter";
const WRITE_SANITIZE_URLS_ON_PASTE_KEY = "write_sanitize_urls_on_paste";
const noop = () => {};

/**
 * 下部パネルをスレ一覧で開いたときは、その板へのスレ立て欄として使う。
 * スレ立ては表示中の板だけが対象なので、ペインの外にある別窓・サイドの編集欄では扱わない。
 */
function useThreadCreateBoard(surface: WriteSurface) {
  const { viewPage } = useTabStore();
  // Android版はスレ立てを初版の範囲外にしている（docs/plans/android-personal-build-plan.md）。
  return surface === "bottom" &&
    !isTauriAndroidBuild() &&
    viewPage.type === "threadList" &&
    canCreateThread(viewPage.boardUrl)
    ? viewPage
    : null;
}

/**
 * 書き込み欄を置く場所。下部パネルはペインに属し、サイドパネルと別窓はペインの外にある。
 * 別窓は開いている間、常に編集欄を持つ。
 */
export type WriteSurface = WriteEditorPlace | "window";

export interface WritePanelContentProps {
  surface?: WriteSurface;
  onClose?: () => void;
  portalContainer?: HTMLElement | null;
}

export const WritePanelContent: React.FC<WritePanelContentProps> = ({
  surface = "bottom",
  ...props
}) => {
  const { isWindowOpen, editorPlace } = useWriteSessionControls();
  const threadCreateBoard = useThreadCreateBoard(surface);
  // メイン窓の場所は、別窓がなく編集欄の場所と一致するときだけ編集欄を持つ。
  // スレ立ては下部パネルだけで扱うため、レス投稿の編集欄の置き場所に関わらず出す。
  if (!threadCreateBoard && surface !== "window" && (isWindowOpen || editorPlace !== surface)) {
    return <WriteEditorElsewhere place={surface} />;
  }
  return <WritePanelEditor surface={surface} {...props} />;
};

const WritePanelEditor: React.FC<WritePanelContentProps & { surface: WriteSurface }> = ({
  surface,
  onClose,
  portalContainer,
}) => {
  // 別窓とサイドの編集欄はペインの下部パネルに属さないため、フォーカス要求はセッション側を使う。
  const isInPane = surface === "bottom";
  const isMobile = isInPane && isTauriAndroidBuild();
  const isWindow = surface === "window";
  const { viewPage, viewTab, dispatch } = useTabStore();
  const threadCreateBoard = useThreadCreateBoard(surface);
  // 変更理由: 設定DialogのPortal先も書き込み窓と同じDocumentへ置き、別窓で
  // メイン窓のテーマ境界へ戻らないようにする。
  const viewSurface = useViewSurface();
  const toast = useToast();
  const { window: viewWindow, document: viewDocument } = viewSurface;
  const bottomPanel = useOptionalBottomPanel();
  // 下部パネルの要求をサイドの編集欄も同時に処理すると、返信が二重に追記される。
  const writePanelInsertRequest =
    surface === "bottom" ? bottomPanel?.writePanelInsertRequest : null;
  const clearWritePanelInsertRequest = bottomPanel?.clearWritePanelInsertRequest ?? noop;
  const closePanel = isWindow ? (onClose ?? noop) : (bottomPanel?.closePanel ?? onClose ?? noop);
  const {
    selectedThreadUrl,
    targets,
    selectThread,
    openWriteWindow,
    editorFocusRequestId,
    consumeEditorFocusRequest,
    setEditorBusy,
  } = useWriteSessionControls();
  const fallbackThreadUrl = viewPage.type === "thread" ? viewPage.threadUrl : "";
  // スレ立てモードでは投稿先が板になる。下書きも板のURLで分けて、レスの下書きと混ぜない。
  const threadUrl = threadCreateBoard?.boardUrl ?? selectedThreadUrl ?? fallbackThreadUrl;
  const [subject, setSubject] = useState("");
  const draft = useWriteDraft(threadUrl);
  const { setDraft } = useWriteDraftActions();
  const handleDraftChange = useCallback(
    (nextMessage: string) => setDraft(threadUrl, nextMessage),
    [setDraft, threadUrl],
  );
  const handleThreadCreated = useCallback(
    (thread: IThread | null) => {
      setSubject("");
      if (!thread) {
        toast.info("スレッドを立てました。一覧に反映されるまで時間がかかることがあります");
        return;
      }
      toast.success("スレッドを立てました");
      dispatch(
        tabActions.openInNewTab({ type: "thread", title: thread.title, threadUrl: thread.url }),
      );
    },
    [dispatch, toast],
  );
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const writePanelFocusRequestId = bottomPanel?.writePanelFocusRequestId ?? null;
  const imgurFileInputRef = useRef<HTMLInputElement | null>(null);
  const [dialogPortalContainer, setDialogPortalContainer] = useState<HTMLElement | null>(
    portalContainer ?? null,
  );
  const [isErrorDialogOpen, setIsErrorDialogOpen] = useState(false);
  const confirmationFrameCleanupRef = useRef<(() => void) | null>(null);
  // 変更理由: 書き込み中の入力欄を増やさず、書き込みに関する設定を
  // パネル内の歯車モーダルへまとめて、必要な時だけ変更できるようにする。
  const [isSettingsDialogOpen, setIsSettingsDialogOpen] = useState(false);
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const { value: submitWithCtrlEnter } = useConfigBooleanSetting(WRITE_SUBMIT_CTRL_ENTER_KEY);
  const { value: sanitizeUrlsOnPaste } = useConfigBooleanSetting(WRITE_SANITIZE_URLS_ON_PASTE_KEY);
  const {
    name,
    mail,
    message,
    status,
    statusText,
    authCode,
    authCodeUrl,
    confirmationPage,
    canSubmit,
    iframeRef,
    setName,
    setMail,
    setMessage,
    submit,
    submitConfirmation,
    handleRetry,
  } = useWrite(threadUrl, {
    draft,
    onDraftChange: handleDraftChange,
    tabId: threadCreateBoard
      ? viewTab.id
      : targets.find((target) => target.threadUrl === threadUrl)?.tabId,
    threadCreate: threadCreateBoard ? { subject, onCreated: handleThreadCreated } : undefined,
  });

  useWriteTextareaAutosize(textareaRef, viewWindow, { message, status, enabled: !isMobile });

  const isSubmitting = status === "submitting";
  const previewId = useId();
  const mediaViewerScopeId = `write-preview:${previewId}:${threadUrl}`;
  const { isImgurUploading, imgurUploadStatus, runImgurUpload, handlePasteClipboardImage } =
    useImgurUpload({
      threadUrl,
      message,
      isSubmitting,
      setMessage,
      setDraft,
      textareaRef,
      viewSurface,
    });
  const isConfirm = status === "confirm" || confirmationPage != null;
  const isConfirmationSubmitting = confirmationPage != null && isSubmitting;
  const writeErrorMessage = statusText || "書き込みに失敗しました";

  useWriteEditorFocus({
    textareaRef,
    viewWindow,
    viewDocument,
    isInPane,
    bottomPanel,
    writePanelFocusRequestId,
    editorFocusRequestId,
    consumeEditorFocusRequest,
    isSubmitting,
    status,
    authCodeUrl,
  });
  const uploadStatusIsVisible =
    isImgurUploading ||
    imgurUploadStatus?.type === "success" ||
    imgurUploadStatus?.type === "error";
  // 認証手順は専用ダイアログで案内し、ステータスバーには同じ案内を残さない。
  const statusBarMessage = uploadStatusIsVisible
    ? (imgurUploadStatus?.message ?? "Imgurに投稿しています...")
    : status === "idle" || (status === "error" && authCodeUrl != null)
      ? null
      : statusText || (status === "error" ? writeErrorMessage : null);
  const statusBarIsError = uploadStatusIsVisible
    ? imgurUploadStatus?.type === "error"
    : status === "error";
  const statusBarIsBusy = isImgurUploading || status === "submitting";
  useEffect(() => {
    // 送信中だけ知らせ、ほかの場所の「こちらに移動」で送信状態を失わないようにする。
    // 送信していない編集欄が解除しないよう、知らせた編集欄だけが元に戻す。
    if (!statusBarIsBusy) return;
    setEditorBusy(true);
    return () => setEditorBusy(false);
  }, [setEditorBusy, statusBarIsBusy]);

  const {
    requestSubmit,
    writeWarnings,
    isWarningDialogOpen,
    setIsWarningDialogOpen,
    removeTrackingParametersAndSubmit,
    confirmWarningSubmit,
  } = useWritePreSubmitWarnings({
    name,
    mail,
    message,
    canSubmit,
    isSubmitting,
    submit,
    setMessage,
    toast,
  });

  const handleMessagePaste = useCallback(
    (event: React.ClipboardEvent<HTMLTextAreaElement>) => {
      // 変更理由: 板・ドメインで自動除去をOFFにした場合は、貼り付け文字列をそのまま編集欄へ渡す。
      if (!sanitizeUrlsOnPaste) return;
      const pastedText = event.clipboardData.getData("text/plain");
      const result = sanitizeUrlsInText(pastedText);
      if (result.removedParameters.length === 0) return;

      event.preventDefault();
      const textarea = event.currentTarget;
      const start = textarea.selectionStart;
      const end = textarea.selectionEnd;
      const nextMessage = `${message.slice(0, start)}${result.text}${message.slice(end)}`;
      const nextCaret = start + result.text.length;

      // 変更理由: 追跡値を除去した貼り付け内容を下書きにも保存し、キャレット位置を維持する。
      setMessage(nextMessage);
      toast.success("貼り付け時にURLパラメータを除去しました");
      viewWindow.requestAnimationFrame(() => {
        if (textarea.isConnected) textarea.setSelectionRange(nextCaret, nextCaret);
      });
    },
    [message, sanitizeUrlsOnPaste, setMessage, toast, viewWindow],
  );

  const handleOpenWriteWindow = useCallback(() => {
    // 別窓のReactツリーを先に作成し、現在の下部パネルは表示場所の重複を避けて閉じる。
    // 戻り値がfalseのときはポップアップがブロックされたため、入力欄を残す。
    const opened = openWriteWindow();
    if (opened !== false) {
      closePanel();
    }
  }, [closePanel, openWriteWindow]);

  const handleConfirmationFrameLoad = useCallback(() => {
    confirmationFrameCleanupRef.current?.();
    confirmationFrameCleanupRef.current = null;
    if (!confirmationPage || !iframeRef.current) return;

    confirmationFrameCleanupRef.current = bindWriteConfirmationFrame(
      iframeRef.current,
      (submission) => void submitConfirmation(submission),
    );
  }, [confirmationPage, iframeRef, submitConfirmation]);

  useEffect(() => {
    return () => {
      confirmationFrameCleanupRef.current?.();
      confirmationFrameCleanupRef.current = null;
    };
  }, [confirmationPage]);

  useEffect(() => {
    // テーマトークンは `.browser-shell[data-theme]` にスコープされるため、
    // body直下のPortalではダークテーマのsurface/textを継承できない。
    setDialogPortalContainer(
      portalContainer ?? viewDocument.querySelector<HTMLElement>(".browser-shell"),
    );
  }, [portalContainer, viewDocument]);

  useEffect(() => {
    // 変更理由: 通常のエラーはステータスバーへ集約し、認証URLが必要な場合だけ
    // コピー操作を提供するDialogを開く。
    setIsErrorDialogOpen(status === "error" && authCodeUrl != null);
  }, [authCodeUrl, status]);

  useWriteInsertRequest({
    textareaRef,
    request: writePanelInsertRequest,
    clearRequest: clearWritePanelInsertRequest,
    threadUrl,
    targets,
    selectThread,
    message,
    setMessage,
  });

  const handleTextareaKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
      if (e.key === "Escape") {
        // IME確定など他のEscapeと区別せず、素直にパネルを閉じる。
        closePanel();
        return;
      }

      if (
        !submitWithCtrlEnter ||
        isSubmitting ||
        !canSubmit ||
        e.key !== "Enter" ||
        !(e.ctrlKey || e.metaKey)
      ) {
        return;
      }

      // textarea の改行より投稿を優先し、送信ショートカットとして一貫動作させる。
      e.preventDefault();
      requestSubmit();
    },
    [canSubmit, closePanel, isSubmitting, requestSubmit, submitWithCtrlEnter],
  );

  return (
    <div className="write-panel">
      {/* 書き込みと画像投稿も取得中の表示と同じ部品を使い、エラー表示の仕様を揃える。 */}
      <OperationStatusItem
        id="write-operation-status"

        message={statusBarMessage}
        busy={statusBarIsBusy}
        isError={statusBarIsError}
      />
      <form
        className={`write-panel__form${isConfirm ? " write-panel__form--confirm" : ""}`}
        onSubmit={(event) => {
          event.preventDefault();
          requestSubmit();
        }}
      >
        {isConfirm && (
          <div className="write-panel__confirm-bar">
            <span>{statusText}</span>
            <button
              type="button"
              className="write-panel__btn write-panel__btn--secondary"
              onClick={handleRetry}
              disabled={isConfirmationSubmitting}
            >
              戻る
            </button>
          </div>
        )}
        {!isConfirm && (
          <>
            {!isInPane && targets.length > 0 && (
              // 投稿先の切り替えは共有書き込み窓とサイドパネルの役割に限定し、各ペインの
              // 下部パネルは表示中スレッドへそのまま投稿する簡潔な入力欄として保つ。
              // サイドパネルは操作中のペインに追従しないため、投稿先を明示して選べるようにする。
              <label className="write-panel__target-group">
                <span className="write-panel__field-label">投稿先</span>
                <select
                  className="write-panel__target-select"
                  value={selectedThreadUrl ?? ""}
                  onChange={(event) => selectThread(event.currentTarget.value)}
                  disabled={isSubmitting || isImgurUploading}
                  aria-label="投稿先スレッド"
                >
                  {targets.map((target) => (
                    <option key={target.threadUrl} value={target.threadUrl}>
                      {target.title}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <input
              ref={imgurFileInputRef}
              className="write-panel__file-input"
              type="file"
              accept="image/*"
              aria-label="Imgurに投稿する画像を選択"
              onChange={(event) => {
                const file = event.currentTarget.files?.[0];
                event.currentTarget.value = "";
                if (file) void runImgurUpload(async () => file);
              }}
            />
            {isMobile && (
              <div className="write-panel__mobile-fields">
                <input
                  className="write-panel__input"
                  aria-label="名前"
                  placeholder="名前"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  disabled={isSubmitting || isImgurUploading}
                />
                <input
                  className="write-panel__input"
                  aria-label="メール"
                  placeholder="E-mail"
                  value={mail}
                  onChange={(event) => setMail(event.target.value)}
                  disabled={isSubmitting || isImgurUploading}
                />
                <button
                  type="submit"
                  className="write-panel__btn write-panel__btn--primary"
                  disabled={!canSubmit || isSubmitting || isImgurUploading}
                >
                  書き込む
                </button>
              </div>
            )}
            {threadCreateBoard && (
              <label className="write-panel__subject-row">
                <span className="write-panel__field-label">タイトル</span>
                <input
                  className="write-panel__input"
                  value={subject}
                  onChange={(event) => setSubject(event.target.value)}
                  disabled={isSubmitting || isImgurUploading}
                  placeholder={`${threadCreateBoard.boardTitle || "この板"}に立てるスレッドのタイトル`}
                />
              </label>
            )}
            <div className="write-panel__body-row">
              <textarea
                ref={textareaRef}
                className="write-panel__textarea"
                rows={1}
                aria-label="本文"
                value={message}
                onPaste={handleMessagePaste}
                onChange={(e) => setMessage(e.target.value)}
                onKeyDown={handleTextareaKeyDown}
                disabled={isSubmitting || isImgurUploading}
                placeholder={
                  threadCreateBoard
                    ? "1の本文を入力..."
                    : threadUrl
                      ? "本文を入力..."
                      : "スレッドを開いてから書き込んでください"
                }
              />
              {/* 送信操作は本文欄の右上に固定して重ね、本文は右パディングで文字と重ならないようにする。 */}
              <div className="write-panel__side">
                {!isMobile && (
                  <button
                    type="submit"
                    className="write-panel__btn write-panel__btn--primary"
                    disabled={!canSubmit || isSubmitting || isImgurUploading}
                    aria-label={threadCreateBoard ? "スレッドを立てる" : "書き込む"}
                    title={threadCreateBoard ? "スレッドを立てる" : "書き込む"}
                  >
                    <ArrowBigUp size={18} aria-hidden="true" />
                  </button>
                )}
                <WriteMoreMenu
                  open={isMenuOpen}
                  onOpenChange={setIsMenuOpen}
                  container={dialogPortalContainer ?? viewDocument.body}
                  busy={isSubmitting || isImgurUploading}
                  hasThread={Boolean(threadUrl)}
                  canOpenWriteWindow={!isWindow}
                  onOpenSettings={() => setIsSettingsDialogOpen(true)}
                  onOpenWriteWindow={handleOpenWriteWindow}
                  onPickLocalImage={() => imgurFileInputRef.current?.click()}
                  onPasteClipboardImage={handlePasteClipboardImage}
                />
              </div>
            </div>
            {isMobile && <WriteCounter threadUrl={threadUrl} message={message} />}
            {status === "error" && (
              <button
                type="button"
                className="write-panel__btn write-panel__btn--secondary write-panel__retry"
                onClick={handleRetry}
              >
                再入力
              </button>
            )}
            <WriteImagePreviews message={message} mediaViewerScopeId={mediaViewerScopeId} />
          </>
        )}
        <iframe
          ref={iframeRef}
          className={`write-panel__iframe${isConfirm ? " write-panel__iframe--visible" : ""}`}
          title={isConfirm ? "書き込み確認" : "write-iframe"}
          aria-hidden={!isConfirm}
          {...(confirmationPage
            ? {
                srcDoc: confirmationPage.html,
                sandbox: "allow-same-origin",
                referrerPolicy: "no-referrer" as const,
                onLoad: handleConfirmationFrameLoad,
              }
            : {})}
        />
      </form>
      {/* 変更理由: パネルの切り抜きや重なり順に制限されず、別窓でも同じ画面内で表示する。 */}
      {createPortal(
        <MediaViewerContainer scopeId={mediaViewerScopeId} />,
        dialogPortalContainer ?? viewDocument.body,
      )}
      <WriteWarningDialog
        open={isWarningDialogOpen}
        onOpenChange={setIsWarningDialogOpen}
        container={dialogPortalContainer ?? undefined}
        warnings={writeWarnings}
        onRemoveTrackingParametersAndSubmit={removeTrackingParametersAndSubmit}
        onSubmitAnyway={confirmWarningSubmit}
      />
      <WriteSettingsDialog
        open={isSettingsDialogOpen}
        onOpenChange={setIsSettingsDialogOpen}
        container={dialogPortalContainer ?? undefined}
        name={name}
        mail={mail}
        onNameChange={setName}
        onMailChange={setMail}
        disabled={isSubmitting}
      />
      <WriteAuthDialog
        open={status === "error" && isErrorDialogOpen}
        onOpenChange={(open) => {
          setIsErrorDialogOpen(open);
          // 閉じる・Esc・背景クリックでも認証案内を解除し、ステータスバーへ残し続けない。
          if (!open) handleRetry();
        }}
        container={dialogPortalContainer ?? undefined}
        authCode={authCode}
        authCodeUrl={authCodeUrl}
      />
    </div>
  );
};
