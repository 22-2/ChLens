import { useEffect, useRef } from "react";
import { createLogger } from "src/app/logger";
import { isTauriRuntime } from "src/app/platform/runtime";
import {
  type TabStoreState,
  useTabDispatch,
  useTabStore,
} from "src/view/browser/state/tabs/use-tab-store";

import { normalizeArchiveReplayThreadUrl } from "../domain";
import {
  type ArchiveReplayMainThreadRequest,
  subscribeArchiveReplayMainThreadRequests,
  subscribeArchiveReplayVisibility,
} from "../platform";
import {
  type ArchiveReplayPosition,
  INITIAL_REPLAY_SCROLL_STATE,
  isReplayScrollStopped,
  useArchiveReplayPositionStore,
} from "./position-store";

const logger = createLogger("archive-replay");

interface MainThreadSyncTarget {
  sessionId: string;
  generation: number;
  paneId: string;
  tabId: string;
}

/**
 * 過去実況窓から通知された現在スレを、Mainの専用ThreadViewタブへ反映する。
 * 変更理由: 再生対象を現在の閲覧タブへ直接上書きすると、実況とは無関係の読書状態を
 * 破壊するため、最初の通知で専用タブを作り、その後は同じタブだけを再利用する。
 */
export function useArchiveReplayMainThreadSync(): void {
  const dispatch = useTabDispatch();
  const { stateRef } = useTabStore();
  const targetRef = useRef<MainThreadSyncTarget | null>(null);

  useEffect(() => {
    if (!isTauriRuntime()) return;

    let disposed = false;
    let unsubscribe: (() => void) | null = null;
    let unsubscribeVisibility: (() => void) | null = null;

    void subscribeArchiveReplayVisibility((windowVisible) => {
      useArchiveReplayPositionStore.setState({
        windowVisible,
        // 閉じた窓の停止状態を、次に開いたときの再生へ持ち越さない。
        ...(windowVisible ? {} : INITIAL_REPLAY_SCROLL_STATE),
      });
    })
      .then((cleanup) => {
        if (disposed) cleanup();
        else unsubscribeVisibility = cleanup;
      })
      .catch((error: unknown) => logger.error("再生窓の表示状態を購読できませんでした", error));

    const handleRequest = (request: ArchiveReplayMainThreadRequest): void => {
      const previousTarget = targetRef.current;
      if (
        previousTarget?.sessionId === request.sessionId &&
        request.generation <= previousTarget.generation
      ) {
        return;
      }

      if (request.followMode === "off") {
        // 停止通知で表示の絞り込みと読み取り専用状態を解除し、古い通知は無視する。
        if (previousTarget?.sessionId === request.sessionId) {
          targetRef.current = { ...previousTarget, generation: request.generation };
          useArchiveReplayPositionStore.setState({
            position: null,
            ...INITIAL_REPLAY_SCROLL_STATE,
          });
        }
        return;
      }

      const current = useArchiveReplayPositionStore.getState();
      const previousPosition =
        previousTarget?.sessionId === request.sessionId ? current.position : null;
      const { scrollPaused, revealRequested } = resolveScrollState(
        previousPosition,
        previousPosition ? current : INITIAL_REPLAY_SCROLL_STATE,
        request,
      );

      const page = {
        type: "thread" as const,
        title: request.title,
        threadUrl: request.threadUrl,
      };
      let target = previousTarget ? findTabById(stateRef.current, previousTarget.tabId) : null;
      // 購読の再作成やタブ移動で一時的に専用タブIDを失っても、同じスレを新規タブ化しない。
      target ??= findThreadTabByUrl(stateRef.current, request.threadUrl);

      const targetPane = stateRef.current.panes.find((pane) => pane.id === target?.paneId);
      const targetTab = targetPane?.tabs.find((tab) => tab.id === target?.tabId);
      const currentPage = targetTab?.history[targetTab.currentIndex];
      const alreadyShowingThread =
        currentPage?.type === "thread" &&
        normalizeArchiveReplayThreadUrl(currentPage.threadUrl) ===
          normalizeArchiveReplayThreadUrl(request.threadUrl);

      // 変更理由: 利用者が先のレスを探している間にスレを切り替えると、見ていた場所を失う。
      // 自動スクロールの停止中は表示中のスレを保ち、再生時刻だけを進める。
      if (
        target &&
        !alreadyShowingThread &&
        previousPosition &&
        !revealRequested &&
        isReplayScrollStopped(request, scrollPaused) &&
        !isLiveRewindToOtherThread(previousPosition, current.waitingRequest, request)
      ) {
        targetRef.current = {
          sessionId: request.sessionId,
          generation: request.generation,
          ...target,
        };
        useArchiveReplayPositionStore.setState({
          position: {
            ...request,
            threadUrl: previousPosition.threadUrl,
            title: previousPosition.title,
            responseNumber: previousPosition.responseNumber,
            tabId: target.tabId,
          },
          scrollPaused,
          revealRequested,
          waitingRequest: request,
        });
        return;
      }

      // 同一スレの時刻通知は位置だけ更新し、毎秒の遷移で選択タブを奪わない。
      if (target && !alreadyShowingThread) {
        dispatch({
          type: "NAVIGATE_TAB",
          paneId: target.paneId,
          tabId: target.tabId,
          page,
        });
      } else if (!target) {
        const beforeTabIds = new Set(
          stateRef.current.panes.flatMap((pane) => pane.tabs.map((tab) => tab.id)),
        );
        // Reducer内で生成したIDは同期refと実描画で異なるため、通知を受けた時点で固定する。
        dispatch({ type: "OPEN_IN_NEW_TAB_FORCE", page, focus: true, tabId: crypto.randomUUID() });

        // TabStoreのdispatchはstateRefを同期更新するため、追加されたタブを直ちに特定できる。
        const inserted = stateRef.current.panes
          .flatMap((pane) => pane.tabs.map((tab) => ({ pane, tab })))
          .find(({ tab }) => !beforeTabIds.has(tab.id));
        if (!inserted) {
          logger.error("Main同期用ThreadViewタブを作成できませんでした", {
            request,
          });
          return;
        }

        target = { paneId: inserted.pane.id, tabId: inserted.tab.id };
      }

      targetRef.current = {
        sessionId: request.sessionId,
        generation: request.generation,
        paneId: target.paneId,
        tabId: target.tabId,
      };
      useArchiveReplayPositionStore.setState({
        position: { ...request, tabId: target.tabId },
        scrollPaused,
        revealRequested,
        waitingRequest: null,
      });
    };

    // 変更理由: 再生を止めている間は次の通知が来ないため、「再生位置へ戻る」を押した時点で
    // 待たせていたスレを開く。待たせていなくても、別のページへ移っていたら再生中のスレへ戻す。
    const unsubscribeReveal = useArchiveReplayPositionStore.subscribe((state, previous) => {
      const target = targetRef.current;
      const request = state.waitingRequest ?? state.position;
      if (!state.revealRequested || previous.revealRequested || !target || !request) return;
      // 受信済みの通知を通常の経路で処理し直すため、記録した世代を1つ戻す。
      targetRef.current = { ...target, generation: request.generation - 1 };
      handleRequest(request);
    });

    void subscribeArchiveReplayMainThreadRequests(handleRequest)
      .then((cleanup) => {
        if (disposed) {
          cleanup();
          return;
        }
        unsubscribe = cleanup;
      })
      .catch((error: unknown) => {
        logger.error("MainのThreadView同期購読に失敗しました", error);
      });

    return () => {
      disposed = true;
      unsubscribe?.();
      unsubscribeVisibility?.();
      unsubscribeReveal();
    };
  }, [dispatch, stateRef]);
}

/** 届いた通知に合わせて、スクロールの停止と表示の要求を決め直す。 */
function resolveScrollState(
  previous: ArchiveReplayPosition | null,
  state: { scrollPaused: boolean; revealRequested: boolean },
  request: ArchiveReplayMainThreadRequest,
): { scrollPaused: boolean; revealRequested: boolean } {
  const autoScroll = request.autoScroll !== false;
  if (request.scroll) {
    return {
      scrollPaused: false,
      revealRequested: state.revealRequested || request.scroll === "reveal" || autoScroll,
    };
  }
  // 追従の種類や自動スクロールを選び直したら、それまでの手のスクロールによる停止は引き継がない。
  const reselected =
    previous !== null &&
    (previous.followMode !== request.followMode || (previous.autoScroll === false && autoScroll));
  if (!reselected) return state;
  return { scrollPaused: false, revealRequested: state.revealRequested || autoScroll };
}

/**
 * ライブ再現で前のスレへ巻き戻したかどうか。
 * 表示中のスレを保つと、再生時刻より後のレスを隠した結果が空の画面になるため、待たせず切り替える。
 */
function isLiveRewindToOtherThread(
  previous: ArchiveReplayPosition,
  waiting: ArchiveReplayMainThreadRequest | null,
  request: ArchiveReplayMainThreadRequest,
): boolean {
  if (request.followMode !== "live") return false;
  if (request.playbackAt === undefined || previous.playbackAt === undefined) return false;
  // 待たせているスレの中での微調整は、巻き戻しとして扱わない。
  if (waiting?.threadUrl === request.threadUrl) return false;
  return request.playbackAt < previous.playbackAt;
}

function findTabById(
  state: TabStoreState,
  tabId: string,
): { paneId: string; tabId: string } | null {
  // タブを別ペインへ移動しても、同じ実況専用タブを再利用できるよう全ペインから探す。
  const pane = state.panes.find((candidate) => candidate.tabs.some((tab) => tab.id === tabId));
  return pane ? { paneId: pane.id, tabId } : null;
}

function findThreadTabByUrl(
  state: TabStoreState,
  threadUrl: string,
): { paneId: string; tabId: string } | null {
  const normalizedUrl = normalizeArchiveReplayThreadUrl(threadUrl);
  for (const pane of state.panes) {
    for (const tab of pane.tabs) {
      const page = tab.history[tab.currentIndex];
      if (
        page?.type === "thread" &&
        normalizeArchiveReplayThreadUrl(page.threadUrl) === normalizedUrl
      ) {
        return { paneId: pane.id, tabId: tab.id };
      }
    }
  }
  return null;
}
