import { type CmSegment, DEFAULT_CM_ESTIMATION_PARAMS } from "../domain/cm-estimation/types";

interface ReplayActivityTrackProps {
  durationSeconds: number;
  binSeconds: number;
  activityCounts: readonly number[];
  segments: readonly CmSegment[];
}

/**
 * シークバーの下に、勢いのヒストグラムとCM区間を同じ時間軸で描く（計画書 §5.3）。
 * 勢いの落ち込みと区間の位置を見比べて、飛ばす前に境界を確かめられるようにする。
 * 値はシークバーと読み上げで得られるため、この帯は装飾として支援技術から隠す。
 */
export function ReplayActivityTrack({
  durationSeconds,
  binSeconds,
  activityCounts,
  segments,
}: ReplayActivityTrackProps) {
  if (durationSeconds <= 0) return null;
  const maxCount = Math.max(0, ...activityCounts);
  // 却下した区間は飛ばないので描かない。
  const visibleSegments = segments.filter((segment) => segment.status !== "rejected");
  return (
    <svg
      className="archive-replay-window__activity-track"
      viewBox={`0 0 ${durationSeconds} 1`}
      preserveAspectRatio="none"
      aria-hidden="true"
      data-testid="replay-activity-track"
    >
      {maxCount > 0
        ? activityCounts.map((count, index) =>
            count > 0 ? (
              <rect
                key={index}
                className="archive-replay-window__activity-bar"
                x={index * binSeconds}
                y={1 - count / maxCount}
                width={Math.min(binSeconds, durationSeconds - index * binSeconds)}
                height={count / maxCount}
              />
            ) : null,
          )
        : null}
      {visibleSegments.map((segment) => (
        <rect
          key={segment.id}
          className={`archive-replay-window__activity-cm archive-replay-window__activity-cm--${segment.status}`}
          x={segment.startSeconds}
          y={0}
          width={Math.max(0, segment.endSeconds - segment.startSeconds)}
          height={1}
        />
      ))}
    </svg>
  );
}

interface ReplaySeekTrackProps {
  durationSeconds: number | undefined;
  position: number;
  activityCounts: readonly number[];
  segments: readonly CmSegment[];
  onSeek: (seconds: number) => void;
}

/** 再生位置のシークバーと、その時間軸にそろえた勢いとCM区間の帯。 */
export function ReplaySeekTrack({
  durationSeconds,
  position,
  activityCounts,
  segments,
  onSeek,
}: ReplaySeekTrackProps) {
  return (
    <div className="archive-replay-window__seek-track">
      <input
        aria-label="過去実況の再生位置"
        type="range"
        min={0}
        max={durationSeconds ?? 1}
        step={0.1}
        value={position}
        disabled={durationSeconds === undefined}
        onChange={(event) => onSeek(Number(event.currentTarget.value))}
      />
      {durationSeconds === undefined ? null : (
        <ReplayActivityTrack
          durationSeconds={durationSeconds}
          binSeconds={DEFAULT_CM_ESTIMATION_PARAMS.binSeconds}
          activityCounts={activityCounts}
          segments={segments}
        />
      )}
    </div>
  );
}
