import type { Dispatch, SetStateAction } from "react";
import { Button } from "src/view/browser/ui/Button";

import type { ArchiveReplayTimeline } from "../domain/archive-replay";
import type { CmSegment } from "../domain/cm-estimation/types";
import type { getCmAdjustedElapsed, resolveCmPlayback } from "../domain/cm-proposal";
import type { CmSyncAnchor, constraintsFromSyncAnchors } from "../domain/sync-anchors";
import { formatReplayDuration } from "./archive-replay-window-helpers";
import { CmRecordingControls } from "./CmRecordingControls";
import { CmSegmentPanel } from "./CmSegmentPanel";

interface Props {
  timeline: ArchiveReplayTimeline;
  cmElapsed: ReturnType<typeof getCmAdjustedElapsed>;
  cmPlayback: ReturnType<typeof resolveCmPlayback>;
  cmSegments: CmSegment[];
  lastSkippedCm: string | null;
  setLastSkippedCm: Dispatch<SetStateAction<string | null>>;
  setDismissedCm: Dispatch<SetStateAction<ReadonlySet<string>>>;
  setSyncRevision: Dispatch<SetStateAction<number>>;
  syncAnchors: CmSyncAnchor[];
  syncConstraints: ReturnType<typeof constraintsFromSyncAnchors>;
  position: number;
  syncOffset: number;
  seek: (position: number) => void;
  updateCmSegment: (
    id: string,
    changes: Partial<Pick<CmSegment, "status" | "startSeconds" | "endSeconds">>,
  ) => void;
  addCmSegment: (start: number, end: number) => void;
  removeCmSegment: (id: string) => void;
  approveAllCm: () => void;
  recordSyncAnchor: () => void;
}

export function CmPlaybackControls({
  timeline,
  cmElapsed,
  cmPlayback,
  cmSegments,
  lastSkippedCm,
  setLastSkippedCm,
  setDismissedCm,
  setSyncRevision,
  syncAnchors,
  syncConstraints,
  position,
  syncOffset,
  seek,
  updateCmSegment,
  addCmSegment,
  removeCmSegment,
  approveAllCm,
  recordSyncAnchor,
}: Props) {
  return (
    <>
      <p className="archive-replay-window__position">
        経過（CM除外後） {formatReplayDuration(cmElapsed.elapsedSeconds)} / 除外{" "}
        {formatReplayDuration(cmElapsed.excludedSeconds)}
      </p>
      {lastSkippedCm ? (
        <Button
          className="archive-replay-window__secondary-button"
          onClick={() => {
            const segment = cmSegments.find((item) => item.id === lastSkippedCm);
            if (!segment) return;
            updateCmSegment(segment.id, { status: "candidate" });
            setLastSkippedCm(null);
            seek(segment.startSeconds + syncOffset);
          }}
        >
          自動スキップを戻す
        </Button>
      ) : null}
      <CmSegmentPanel
        duration={timeline.durationSeconds}
        segments={cmSegments}
        position={position - syncOffset}
        comments={timeline.comments}
        add={addCmSegment}
        remove={removeCmSegment}
        approveAll={approveAllCm}
        update={updateCmSegment}
      />
      <Button
        className="archive-replay-window__secondary-button"
        onClick={() => {
          setSyncRevision(0);
          recordSyncAnchor();
        }}
      >
        ここで合っている
      </Button>
      <p className="archive-replay-window__note">
        同期点 {syncAnchors.length}件 / 有効なCM合計 {syncConstraints.constraints.length}件
      </p>
      {syncConstraints.constraints.map((constraint, index) => (
        <p
          className="archive-replay-window__note"
          key={`${constraint.fromSeconds}-${constraint.toSeconds}-${index}`}
        >
          {formatReplayDuration(constraint.fromSeconds)}〜
          {formatReplayDuration(constraint.toSeconds)} のCM合計{" "}
          {formatReplayDuration(constraint.totalCmSeconds)}
        </p>
      ))}
      <CmRecordingControls
        timeline={timeline}
        position={position - syncOffset}
        segments={cmSegments}
        constraints={syncConstraints.constraints}
        add={addCmSegment}
      />
      {cmPlayback.proposal ? (
        <div
          className="archive-replay-window__cm-proposal"
          role="status"
          title={cmPlayback.proposal.reasons.join("、")}
        >
          <span>
            CMかも（残り{" "}
            {formatReplayDuration(cmPlayback.proposal.endSeconds + syncOffset - position)}）
          </span>
          <Button
            onClick={() => {
              const segment = cmPlayback.proposal;
              if (!segment) return;
              updateCmSegment(segment.id, { status: "approved" });
              seek(segment.endSeconds + syncOffset);
            }}
          >
            CMをスキップ
          </Button>
          <Button
            className="archive-replay-window__secondary-button"
            onClick={() =>
              cmPlayback.proposal && updateCmSegment(cmPlayback.proposal.id, { status: "rejected" })
            }
          >
            違う
          </Button>
          <Button
            className="archive-replay-window__secondary-button"
            onClick={() =>
              cmPlayback.proposal &&
              setDismissedCm((current) => new Set([...current, cmPlayback.proposal!.id]))
            }
          >
            閉じる
          </Button>
        </div>
      ) : null}
    </>
  );
}
