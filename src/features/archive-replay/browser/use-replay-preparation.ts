import { useCallback, useEffect, useRef, useState } from "react";
import { createLogger } from "src/app/logger";

import type { ProgramWork } from "../domain/broadcast-schedule";
import {
  type PreparedReplay,
  prepareReplay,
  type PrepareReplayRequest,
  type PrepareReplayStage,
} from "./prepare-replay";

const logger = createLogger("archive-replay");

type PreparationState =
  | { status: "idle" }
  | { status: "running"; stage: PrepareReplayStage }
  | { status: "choose-work"; request: PrepareReplayRequest; works: readonly ProgramWork[] }
  | { status: "failed"; message: string }
  | { status: "ready"; replay: PreparedReplay };

/** 作品名と話数からの準備を実行し、途中経過と結果を持つ。 */
export function useReplayPreparation(onReady: (replay: PreparedReplay) => void) {
  const [state, setState] = useState<PreparationState>({ status: "idle" });
  const abortRef = useRef<AbortController | null>(null);

  const cancel = useCallback(() => {
    if (!abortRef.current) return;
    abortRef.current.abort();
    abortRef.current = null;
    setState({ status: "idle" });
  }, []);
  // 窓を閉じたら、残りのページを索引へ取りに行かない。
  useEffect(() => () => abortRef.current?.abort(), []);

  const prepare = useCallback(
    async (request: PrepareReplayRequest) => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      setState({ status: "running", stage: "schedule" });
      try {
        const result = await prepareReplay(request, {
          signal: controller.signal,
          onStage: (stage) => {
            if (!controller.signal.aborted) setState({ status: "running", stage });
          },
        });
        if (controller.signal.aborted) return;
        if (result.status === "ready") {
          setState({ status: "ready", replay: result.replay });
          onReady(result.replay);
        } else if (result.status === "choose-work") {
          setState({ status: "choose-work", request, works: result.works });
        } else {
          setState({ status: "failed", message: result.message });
        }
      } catch (error) {
        if (controller.signal.aborted) return;
        logger.error("作品名と話数からの準備に失敗しました", error);
        setState({
          status: "failed",
          message: error instanceof Error ? error.message : "準備に失敗しました",
        });
      } finally {
        if (abortRef.current === controller) abortRef.current = null;
      }
    },
    [onReady],
  );

  return { state, prepare, cancel };
}

export type ReplayPreparationController = ReturnType<typeof useReplayPreparation>;
