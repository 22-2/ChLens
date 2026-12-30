import { type ReactNode, type RefObject, useMemo } from "react";
import type { ArchiveReplayPosition } from "src/features/archive-replay/browser/position-store";
import { useReplayAutoScroll } from "src/features/archive-replay/browser/use-replay-auto-scroll";
import {
  ArchiveReplayPositionLine,
  getReplayBoundaryIndex,
} from "src/features/archive-replay/ui/ArchiveReplayPositionLine";
import type { UseThreadVirtualListResult } from "src/features/thread/browser/use-thread-virtual-list";

/** 再生位置の線を、表示中のどのレスの前へ置くか。線を出さない画面では-1。 */
export function useReplayBoundary(
  position: ArchiveReplayPosition | null,
  responses: readonly { num: number; date?: string }[],
): number {
  return useMemo(
    () =>
      position && position.followMode !== "live"
        ? getReplayBoundaryIndex(responses, position.playbackAt, position.responseNumber)
        : -1,
    [position, responses],
  );
}

interface UseThreadReplayLineOptions {
  position: ArchiveReplayPosition | null;
  boundary: number;
  ready: boolean;
  suspended: boolean;
  isAtLiveEdge: boolean;
  scrollContainerRef: RefObject<HTMLElement | null>;
  virtualList: Pick<UseThreadVirtualListResult, "scrollToReplayLine" | "isReplayLineInView">;
}

/** 過去実況の専用タブで、再生位置への自動スクロールをつなぎ、再生位置の線を返す。 */
export function useThreadReplayLine({
  virtualList,
  ...options
}: UseThreadReplayLineOptions): ReactNode {
  useReplayAutoScroll({
    ...options,
    scrollToLine: virtualList.scrollToReplayLine,
    isLineInView: virtualList.isReplayLineInView,
  });
  return options.boundary >= 0 ? (
    <ArchiveReplayPositionLine
      key="archive-replay-position"
      playbackAt={options.position?.playbackAt}
    />
  ) : null;
}
