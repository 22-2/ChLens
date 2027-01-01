import { getThreadCreateFormData, getWriteFormData } from "packages/chlib/src/index";
import {
  type FormEvent,
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { platform } from "src/app";
import { wait } from "src/app/Defer";
import { createLogger } from "src/app/logger";
import { isTauriRuntime } from "src/app/platform/runtime";
import type { WriteFormData } from "src/app/platform/types";
import { findCreatedThreadOnBoard } from "src/features/write/browser/created-thread";
import {
  readWriteIframeMessage,
  shouldUseTauriWrite,
  submitFormInIframe,
  submitTauriWrite,
} from "src/features/write/browser/write-transport";
import type { IThread } from "src/service-container/interfaces";
import { useScopedConfigStringSetting } from "src/view/browser/hooks/use-scoped-config-string-setting";
import { useViewSurface } from "src/view/browser/hooks/use-view-surface";
import { tabActions } from "src/view/browser/state/tabs/tab-store-actions";
import { useTabStore } from "src/view/browser/state/tabs/use-tab-store";
import type { ThreadFollow } from "src/view/browser/utils/thread-follow-sync";
import {
  notifyThreadWriteCompleted,
  notifyThreadWriteStarted,
  type PendingWritePayload,
  resolveWriteSuccessDelayMs,
} from "src/view/browser/utils/thread-write-sync";
import {
  type WriteConfirmationPage,
  type WriteConfirmationSubmission,
} from "src/view/browser/utils/write-confirmation";
import { isPostedToThread, type WriteResultMessage } from "src/view/browser/utils/write-result";

const logger = createLogger("write");

// -----------------------------------------------------------------------
// 定数
// -----------------------------------------------------------------------
// postMessage を受け取れない環境でも「書き込み中...」で固着しないための上限待機時間
const SUBMIT_WATCHDOG_MS = 20_000;

// -----------------------------------------------------------------------
// 型
// -----------------------------------------------------------------------
export type WriteStatus = "idle" | "submitting" | "confirm" | "success" | "error";

export interface UseWriteResult {
  name: string;
  mail: string;
  message: string;
  status: WriteStatus;
  statusText: string;
  authCode: string | null;
  authCodeUrl: string | null;
  confirmationPage: WriteConfirmationPage | null;
  canSubmit: boolean;
  iframeRef: RefObject<HTMLIFrameElement | null>;
  setName: (v: string) => void;
  setMail: (v: string) => void;
  setMessage: (v: string) => void;
  submit: (messageOverride?: string) => Promise<void>;
  submitConfirmation: (submission: WriteConfirmationSubmission) => Promise<void>;
  handleSubmit: (e: FormEvent) => Promise<void>;
  handleRetry: () => void;
}

export interface UseWriteOptions {
  /** 投稿先を切り替えたときに復元する、スレッド単位の下書き。 */
  draft?: string;
  /** 下書きの変更を表示場所の外に保存するための通知。 */
  onDraftChange?: (message: string) => void;
  /**
   * 直近の次スレ・本流スレへの移動。
   * 利用者が投稿先を切り替えた場合と区別し、移動のときだけエラーと送信中の状態を引き継ぐ。
   */
  lastFollow?: ThreadFollow | null;
  /** 共有書き込み窓から再取得する対象タブ。 */
  tabId?: string;
  /**
   * 指定すると、第1引数を板URLとして新しいスレッドを立てる（スレ立てモード）。
   * 送信経路・確認ページ・認証の扱いはレス投稿と同じで、送る項目と成功後の処理だけが変わる。
   */
  threadCreate?: ThreadCreateRequest;
}

/** 送信した本文と、その本文を送ったスレの下書きを消す処理。 */
interface WriteSubmission {
  message: string;
  clearDraft: () => void;
}

export interface ThreadCreateRequest {
  /** 新しいスレッドのタイトル。 */
  subject: string;
  /** 立てたスレを一覧から探し終えたときに呼ぶ。見つからなければ null を渡す。 */
  onCreated: (thread: IThread | null) => void;
}

// -----------------------------------------------------------------------
// 純粋関数: BBS種別に応じたフォームデータを組み立てる
// submit_res.js の _getFormData に相当
// -----------------------------------------------------------------------
function buildFormData(
  targetUrl: string,
  name: string,
  mail: string,
  message: string,
  subject: string | undefined,
): WriteFormData | null {
  // 変更理由: 投稿先ごとのURL形式・項目名・文字コードをUI側へ重複させず、chlibでフォーム仕様を解決する。
  const input = { name, mail, message, nowSeconds: Math.floor(Date.now() / 1000) };
  return subject === undefined
    ? getWriteFormData(targetUrl, input)
    : getThreadCreateFormData(targetUrl, { ...input, subject });
}

// -----------------------------------------------------------------------
// 純粋関数: declarativeNetRequest でリクエストヘッダーを書き換える
// (プラットフォーム抽象化レイヤーへ委譲)
// -----------------------------------------------------------------------
async function setupHeaderModifier(formAction: string): Promise<void> {
  await platform.http.setupWriteHeaders(formAction);
}

// -----------------------------------------------------------------------
// フック本体
// -----------------------------------------------------------------------
export function useWrite(threadUrl: string, options: UseWriteOptions = {}): UseWriteResult {
  const { draft, onDraftChange, lastFollow = null, tabId, threadCreate } = options;
  const subject = threadCreate?.subject;
  const onThreadCreatedRef = useRef(threadCreate?.onCreated);
  const { dispatch } = useTabStore();
  // 変更理由: 別窓のiframe通知・送信監視・成功表示のタイマーを、書き込み窓自身の
  // Windowへ登録し、メイン窓のライフサイクルに依存しないようにする。
  const { window: viewWindow } = useViewSurface();

  const { value: name, setValue: setName } = useScopedConfigStringSetting(
    "default_name",
    threadUrl,
  );
  const { value: mail, setValue: setMail } = useScopedConfigStringSetting(
    "default_mail",
    threadUrl,
  );
  const [message, setMessageState] = useState(() => draft ?? "");
  const [status, setStatus] = useState<WriteStatus>("idle");
  const [statusText, setStatusText] = useState("");
  const [authCode, setAuthCode] = useState<string | null>(null);
  const [authCodeUrl, setAuthCodeUrl] = useState<string | null>(null);
  const [confirmationPage, setConfirmationPage] = useState<WriteConfirmationPage | null>(null);

  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const pendingSubmittedWriteRef = useRef<PendingWritePayload | null>(null);
  const pendingThreadCreateRef = useRef<{ subject: string; submittedAt: number } | null>(null);
  const submitWatchdogTimerRef = useRef<number | null>(null);
  const statusRef = useRef<WriteStatus>("idle");
  const previousThreadUrlRef = useRef(threadUrl);
  const handledFollowRef = useRef(lastFollow);
  const submissionRef = useRef<WriteSubmission | null>(null);
  const messageRef = useRef(message);
  const onDraftChangeRef = useRef(onDraftChange);

  // 送信結果は送信時より後の描画で届くため、その時点の本文と保存先を参照できるようにする。
  useLayoutEffect(() => {
    messageRef.current = message;
    onDraftChangeRef.current = onDraftChange;
  }, [message, onDraftChange]);

  useEffect(() => {
    statusRef.current = status;
  }, [status]);

  useEffect(() => {
    onThreadCreatedRef.current = threadCreate?.onCreated;
  }, [threadCreate?.onCreated]);

  const clearSubmitWatchdog = useCallback(() => {
    const timerId = submitWatchdogTimerRef.current;
    if (timerId == null) {
      return;
    }
    viewWindow.clearTimeout(timerId);
    submitWatchdogTimerRef.current = null;
  }, [viewWindow]);

  const armSubmitWatchdog = useCallback(() => {
    clearSubmitWatchdog();
    submitWatchdogTimerRef.current = viewWindow.setTimeout(() => {
      if (statusRef.current !== "submitting") {
        return;
      }

      pendingSubmittedWriteRef.current = null;
      pendingThreadCreateRef.current = null;
      logger.error("書き込み結果の通知を受信できませんでした");
      // 変更理由: 通知欠落は投稿成否を確認できない失敗なので、通常のidleへ戻すと
      // 警告がボタン下へ残り、共通の失敗ダイアログにも表示されなくなる。
      setStatus("error");
      setStatusText("書き込み結果の通知を受信できなかったため待機を解除しました");
    }, SUBMIT_WATCHDOG_MS);
  }, [clearSubmitWatchdog, viewWindow]);

  const clearTauriWriteAttempt = useCallback(() => {
    setConfirmationPage(null);
    setAuthCode(null);
    setAuthCodeUrl(null);
  }, []);

  const resetWriteAttempt = useCallback(() => {
    clearSubmitWatchdog();
    pendingSubmittedWriteRef.current = null;
    pendingThreadCreateRef.current = null;
    clearTauriWriteAttempt();
    setStatus("idle");
    setStatusText("");
  }, [clearSubmitWatchdog, clearTauriWriteAttempt]);

  const setMessage = useCallback(
    (value: string) => {
      setMessageState(value);
      onDraftChange?.(value);
      // 失敗の表示は、利用者が本文を書き直し始めた時点で役目を終える。
      if (statusRef.current === "error") {
        statusRef.current = "idle";
        resetWriteAttempt();
      }
    },
    [onDraftChange, resetWriteAttempt],
  );

  const clearSubmittedMessage = useCallback((submission: WriteSubmission | null) => {
    submission?.clearDraft();
    // 変更理由: 送信中に別のスレへ移り、その下書きを表示していることがある。
    // 送った本文がそのまま残っているときだけ入力欄を空にし、書きかけの本文を消さない。
    if (submission != null && messageRef.current !== submission.message) return;
    setMessageState("");
    onDraftChangeRef.current?.("");
  }, []);

  useEffect(() => clearSubmitWatchdog, [clearSubmitWatchdog]);

  useEffect(() => {
    const previousThreadUrl = previousThreadUrlRef.current;
    previousThreadUrlRef.current = threadUrl;
    // 同じ移動を二度使うと、後から同じスレへ手動で切り替えたときも移動と誤認する。
    const follow = handledFollowRef.current === lastFollow ? null : lastFollow;
    handledFollowRef.current = lastFollow;
    if (previousThreadUrl === threadUrl) {
      return;
    }

    // 変更理由: 実況中は次スレ・本流スレへ自動で移るため、ここで状態を消すと
    // 書き込みの失敗に気づく前に表示がなくなる。送信中も結果が届くまで保ち、二重送信を防ぐ。
    const isFollowed =
      follow?.fromThreadUrl === previousThreadUrl && follow.toThreadUrl === threadUrl;
    if (isFollowed && (statusRef.current === "error" || statusRef.current === "submitting")) {
      return;
    }

    // 変更理由: 下部パネルは投稿先を切り替えても同じコンポーネントを使い続けるため、
    // 旧スレの確認・送信待ち状態を残すと新スレの投稿ボタンが無効になったり、
    // 旧iframeの結果を新スレの結果として表示したりする。本文の下書きは残しつつ、
    // スレッドに紐づく通信状態だけを新しい送信先へ切り替える。
    resetWriteAttempt();

    if (!isTauriRuntime() && iframeRef.current) {
      iframeRef.current.src = "about:blank";
    }
  }, [lastFollow, resetWriteAttempt, threadUrl]);

  // 変更理由: 別窓で開いたまま同じスレへ返信引用を追加するとthreadUrlは変わらない。
  // URL切替用effectだけで下書きを同期すると、その引用がtextareaへ届かないため、
  // 外部セッションの本文変更を独立して反映する。
  // 変更理由: useLayoutEffectで描画直後に同期する。useEffectは描画後に遅れて走ることがあり、
  // その間に打たれた文字を古い下書きで上書きして、文字が戻りキャレットが末尾へ飛ぶため。
  useLayoutEffect(() => {
    if (draft === undefined) {
      return;
    }

    // oxlint-disable-next-line react/set-state-in-effect -- 呼び出し元が下書きを制御しない場合も入力状態を保持するため、外部更新をローカルstateへ同期する。
    setMessageState((currentMessage) => (currentMessage === draft ? currentMessage : draft));
  }, [draft]);

  // 成功表示を残す3秒間も新しい本文があれば送信できるようにする。
  // 失敗したときも、間に別の操作を挟まずそのまま送り直せるようにする。
  const canSubmit =
    (status === "idle" || status === "success" || status === "error") &&
    threadUrl !== "" &&
    message.trim() !== "" &&
    (subject === undefined || subject.trim() !== "");

  // 書き込み成功後、少し待ってから idle に戻す
  useEffect(() => {
    if (status !== "success") return;
    const id = viewWindow.setTimeout(() => {
      setStatus("idle");
      setStatusText("");
    }, 3000);
    return () => viewWindow.clearTimeout(id);
  }, [status, viewWindow]);

  const handleWriteResult = useCallback(
    (data: WriteResultMessage, submission: WriteSubmission | null = submissionRef.current) => {
      switch (data.type) {
        case "success":
          clearSubmitWatchdog();
          clearTauriWriteAttempt();
          setStatus("success");
          setStatusText("書き込みました");
          clearSubmittedMessage(submission);

          void (async () => {
            const delayMs = resolveWriteSuccessDelayMs(data.message);
            const pendingThreadCreate = pendingThreadCreateRef.current;
            pendingThreadCreateRef.current = null;
            if (pendingThreadCreate) {
              // 掲示板は結果ページに新しいスレッドキーを返さないため、一覧を取り直して探す。
              await wait(delayMs);
              const createdThread = await findCreatedThreadOnBoard(
                threadUrl,
                pendingThreadCreate.subject,
                pendingThreadCreate.submittedAt,
              );
              onThreadCreatedRef.current?.(createdThread);
              // 立てたスレを一覧にも出すため、板のタブを取り直す。
              const reloadList = tabActions.reload("threadList");
              dispatch(tabId ? { ...reloadList, tabId } : reloadList);
              return;
            }
            const pendingSubmittedWrite = pendingSubmittedWriteRef.current;
            pendingSubmittedWriteRef.current = null;
            pendingThreadCreateRef.current = null;

            // 変更理由: 再取得待ちの間に自動更新で投稿レスが届くため、
            // 自分レスの照合情報は成功確定時に配信し、待機は通信だけに適用する。
            if (pendingSubmittedWrite) {
              // 変更理由: 次スレへ転送された投稿のレス番号は別スレの番号なので、このスレの判定には使わない。
              const resNum = isPostedToThread(data.postPlace, pendingSubmittedWrite.threadUrl)
                ? data.resNum
                : undefined;
              notifyThreadWriteCompleted({
                ...pendingSubmittedWrite,
                ...(resNum != null ? { resNum } : {}),
              });
            }

            // 変更理由: 旧UIは投稿完了ページが要求する待ち時間だけ待ってから再取得しており、
            // 即 reload すると dat 反映前の内容を掴んで「もう一度更新しないと見えない」回帰になる。
            await wait(delayMs);

            // 変更理由: 投稿後の強制再取得も通常の RELOAD 経路へ寄せ、
            // manual reload / auto refresh と同じ forceUpdate 振る舞いを保つ。
            // 待っている間に一覧へ戻ることがあるため、スレを表示しているときだけ更新する。
            const reloadThread = tabActions.reload("thread");
            dispatch(tabId ? { ...reloadThread, tabId } : reloadThread);
          })();
          break;
        case "confirm":
          clearSubmitWatchdog();
          if (data.page) {
            setConfirmationPage(data.page);
          } else {
            clearTauriWriteAttempt();
          }
          // 確認ページはTauriでは安全化したHTMLを表示し、ブラウザ版では従来のiframeを見せる。
          setStatus("confirm");
          setStatusText("確認ページが表示されています");
          break;
        case "auth-code":
          clearSubmitWatchdog();
          clearTauriWriteAttempt();
          pendingSubmittedWriteRef.current = null;
          pendingThreadCreateRef.current = null;
          // 変更理由: 認証コードはステータスバーに全文を流すと読みにくくコピーもしづらいため、認証ダイアログで扱う。
          setAuthCode(data.code);
          setAuthCodeUrl(data.url);
          setStatus("error");
          setStatusText("認証が必要です。認証ダイアログの案内に従ってください");
          break;
        case "error":
          clearSubmitWatchdog();
          clearTauriWriteAttempt();
          pendingSubmittedWriteRef.current = null;
          pendingThreadCreateRef.current = null;
          // サーバーによる拒否も例外と同じく記録し、表示だけでは追えない失敗を調査できるようにする。
          logger.error("書き込みが拒否されました:", data.message ?? "エラー詳細なし");
          setStatus("error");
          setStatusText(
            data.message ? `書き込み失敗: ${String(data.message)}` : "書き込みに失敗しました",
          );
          break;
      }
    },
    [
      clearSubmitWatchdog,
      clearSubmittedMessage,
      clearTauriWriteAttempt,
      dispatch,
      tabId,
      threadUrl,
    ],
  );

  // iframe からの postMessage を処理する (cs_write.js との通信)
  useEffect(() => {
    const handleMessage = (e: MessageEvent) => {
      const result = readWriteIframeMessage(e, threadUrl);
      if (result) handleWriteResult(result);
    };
    viewWindow.addEventListener("message", handleMessage);
    return () => viewWindow.removeEventListener("message", handleMessage);
  }, [handleWriteResult, threadUrl, viewWindow]);

  const submit = useCallback(
    async (messageOverride?: string) => {
      const messageToSubmit = messageOverride ?? message;
      if (!canSubmit || !messageToSubmit.trim()) return;

      const formData = buildFormData(threadUrl, name, mail, messageToSubmit, subject);
      if (!formData) {
        pendingSubmittedWriteRef.current = null;
        pendingThreadCreateRef.current = null;
        setStatus("error");
        setStatusText("このURLへの書き込み形式を判定できませんでした");
        return;
      }

      const submission: WriteSubmission = {
        message: messageToSubmit,
        clearDraft: () => onDraftChange?.(""),
      };
      submissionRef.current = submission;
      const submittedAt = Date.now();
      if (subject !== undefined) {
        // スレ立てはまだスレッドがないため、自分レスの照合ではなく立てたスレの検索に使う。
        pendingThreadCreateRef.current = { subject, submittedAt };
      } else {
        pendingSubmittedWriteRef.current = {
          threadUrl,
          message: messageToSubmit,
          inputName: name,
          inputMail: mail,
          submittedAt,
        };

        // 変更理由: ベースラインを送信時点で確定させる。3 秒の待機中に自動更新が走ると
        // responseCountRef が新着込みの値に更新され、hasAdvancedSinceSubmit が永久に
        // false になる競合を防ぐため、送信直後に同期イベントで通知する。
        notifyThreadWriteStarted({ threadUrl, submittedAt });
      }

      // 前回の失敗で残った認証の案内を、新しい送信へ持ち越さない。
      clearTauriWriteAttempt();
      setStatus("submitting");
      setStatusText("書き込み中...");
      const useTauriHttp = shouldUseTauriWrite(isTauriRuntime());
      if (!useTauriHttp) {
        armSubmitWatchdog();
      }

      try {
        await setupHeaderModifier(formData.action);
      } catch (error) {
        logger.error("書き込み用リクエストヘッダーの設定に失敗しました:", error);
        handleWriteResult({
          type: "error",
          message: error instanceof Error ? error.message : String(error),
        });
        return;
      }

      if (
        (typeof __CHLENS_TAURI_BUILD__ === "undefined" || __CHLENS_TAURI_BUILD__) &&
        useTauriHttp
      ) {
        try {
          const { getWriteFormFields } = await import("src/app/platform/tauri/WriteForm");
          handleWriteResult(
            await submitTauriWrite(
              {
                action: formData.action,
                charset: formData.charset,
                fields: getWriteFormFields(formData),
                referer: formData.referer ?? formData.action,
                bootstrapUrl: threadUrl,
              },
              formData.action,
            ),
            submission,
          );
        } catch (error) {
          logger.error("Tauri版の書き込みに失敗しました:", error);
          handleWriteResult({
            type: "error",
            message: error instanceof Error ? error.message : String(error),
          });
        }
        return;
      }

      const iframe = iframeRef.current;
      if (!iframe) {
        logger.error("書き込みフォームのiframeを初期化できませんでした");
        handleWriteResult({ type: "error", message: "書き込みフォームを初期化できませんでした" });
        return;
      }

      submitFormInIframe(iframe, formData, (failureMessage) =>
        handleWriteResult({ type: "error", message: failureMessage }),
      );
    },
    [
      armSubmitWatchdog,
      canSubmit,
      clearTauriWriteAttempt,
      handleWriteResult,
      threadUrl,
      name,
      mail,
      message,
      onDraftChange,
      subject,
    ],
  );

  const submitConfirmation = useCallback(
    async (submission: WriteConfirmationSubmission) => {
      const page = confirmationPage;
      const form = page?.forms.find((candidate) => candidate.id === submission.formId);
      if (!page || !form) {
        handleWriteResult({
          type: "error",
          message: "確認ページの送信フォームを特定できませんでした",
        });
        return;
      }

      // iframe内のイベントリスナーは確認ページを表示したrenderの関数を保持するため、
      // React stateではなく最新statusRefを参照して二重送信を止める。
      if (statusRef.current === "submitting") return;
      statusRef.current = "submitting";
      setStatus("submitting");
      setStatusText("確認ページを送信中...");

      if (typeof __CHLENS_TAURI_BUILD__ === "undefined" || __CHLENS_TAURI_BUILD__) {
        try {
          handleWriteResult(
            await submitTauriWrite(
              {
                action: form.action,
                charset: page.charset,
                fields: submission.fields,
                referer: page.sourceUrl,
              },
              page.expectedAction,
            ),
          );
        } catch (error) {
          logger.error("Tauri版の確認ページ送信に失敗しました:", error);
          handleWriteResult({
            type: "error",
            message: error instanceof Error ? error.message : String(error),
          });
        }
      } else {
        logger.error("Chrome版ではTauri専用の確認送信を実行できません");
        handleWriteResult({
          type: "error",
          message: "確認ページの送信に失敗しました",
        });
      }
    },
    [confirmationPage, handleWriteResult],
  );

  const handleSubmit = useCallback(
    async (e: FormEvent) => {
      e.preventDefault();
      await submit();
    },
    [submit],
  );

  return {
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
    handleSubmit,
    handleRetry: resetWriteAttempt,
  };
}
