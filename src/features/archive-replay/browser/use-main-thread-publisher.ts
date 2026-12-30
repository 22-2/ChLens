import { type RefObject, useCallback, useEffect, useRef, useState } from "react";
import { createLogger } from "src/app/logger";

import type { ArchiveReplayMainThreadRequest } from "../platform";

const logger = createLogger("archive-replay");

export type ReplayFollowMode = NonNullable<ArchiveReplayMainThreadRequest["followMode"]>;

interface UseMainThreadPublisherOptions {
  /** 再生位置に対応するスレとレス。ログを読み込んでいない間はnull。 */
  selection: Pick<ArchiveReplayMainThreadRequest, "threadUrl" | "responseNumber" | "title"> | null;
  /** 再生位置に対応する、ログ上の時刻（ミリ秒）。 */
  playbackAt: number | null;
  /** 移動のたびに変わる値。同じ位置への移動でも、待たせている指示を送る。 */
  moveRevision: number;
  sessionIdRef: RefObject<string>;
  publisher: (request: ArchiveReplayMainThreadRequest) => Promise<void>;
}

/** 再生中のスレと位置を、選ばれた追従の方法でアプリ本体の専用タブへ通知する。 */
export function useMainThreadPublisher({
  selection,
  playbackAt,
  moveRevision,
  sessionIdRef,
  publisher,
}: UseMainThreadPublisherOptions) {
  const [followMode, setFollowMode] = useState<ReplayFollowMode>("live");
  const [autoScroll, setAutoScroll] = useState(true);
  const lastPositionKeyRef = useRef<string | null>(null);
  const generationRef = useRef(0);
  const resumeScrollRef = useRef(false);

  const publish = useCallback(
    (mode: ReplayFollowMode, scroll?: ArchiveReplayMainThreadRequest["scroll"], force = false) => {
      if (!selection || playbackAt === null) return;
      // スレURLだけでは同一スレ内を追従できないため、レスとログ時刻も通知の識別子に含める。
      const positionKey = `${mode}:${autoScroll}:${selection.threadUrl}:${selection.responseNumber}:${Math.floor(playbackAt / 1_000)}`;
      if (!force && scroll === undefined && lastPositionKeyRef.current === positionKey) return;
      const request: ArchiveReplayMainThreadRequest = {
        version: 1,
        sessionId: sessionIdRef.current,
        generation: generationRef.current++,
        threadUrl: selection.threadUrl,
        responseNumber: selection.responseNumber,
        title: selection.title,
        playbackAt,
        followMode: mode,
        autoScroll,
        ...(scroll === undefined ? {} : { scroll }),
      };
      lastPositionKeyRef.current = positionKey;
      void publisher(request).catch((publishError: unknown) => {
        if (lastPositionKeyRef.current === positionKey) lastPositionKeyRef.current = null;
        logger.error("MainのThreadView同期に失敗しました", publishError);
      });
    },
    [autoScroll, playbackAt, publisher, selection, sessionIdRef],
  );

  useEffect(() => {
    if (followMode === "off") return;
    // レス境界と秒単位の位置を共有し、同じ位置のフレームだけ通知を抑制する。
    publish(followMode, resumeScrollRef.current ? "resume" : undefined);
    resumeScrollRef.current = false;
  }, [followMode, moveRevision, publish]);

  const changeFollowMode = useCallback(
    (mode: ReplayFollowMode) => {
      if (mode === "off") publish("off", undefined, true);
      lastPositionKeyRef.current = null;
      setFollowMode(mode);
    },
    [publish],
  );

  /** 自動スクロールの設定によらず、再生中のスレと位置をアプリ本体に表示する。 */
  const revealMainThread = useCallback(
    () => publish(followMode === "off" ? "position" : followMode, "reveal"),
    [followMode, publish],
  );

  /** 次の移動の通知で、手のスクロールによる停止を解く。スレ画面で選んだ移動先を追うために使う。 */
  const resumeScrollOnNextMove = useCallback(() => {
    resumeScrollRef.current = true;
  }, []);

  const resetMainThread = useCallback(() => {
    lastPositionKeyRef.current = null;
    generationRef.current = 0;
    resumeScrollRef.current = false;
  }, []);

  return {
    followMode,
    changeFollowMode,
    autoScroll,
    setAutoScroll,
    revealMainThread,
    resumeScrollOnNextMove,
    resetMainThread,
  };
}
