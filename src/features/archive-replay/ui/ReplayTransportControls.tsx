import { Pause, Play, RotateCcw, Undo2 } from "lucide-react";
import { Button } from "src/view/browser/ui/Button";

import type { CmSegment } from "../domain/cm-estimation/types";
import type { ReplayProgramMarker } from "../domain/program-markers";
import { formatReplayDuration } from "./archive-replay-window-helpers";
import { ReplaySeekTrack } from "./ReplaySeekTrack";

interface ReplayTransportControlsProps {
  /** 読み込み済みのログの長さ。未読み込みの間はundefinedで、操作を無効にする。 */
  durationSeconds: number | undefined;
  position: number;
  /** 再生位置に対応する、ログ上の時刻の表示。 */
  replayTime: string;
  playing: boolean;
  onTogglePlaying: () => void;
  activityCounts: readonly number[];
  segments: readonly CmSegment[];
  markers: readonly ReplayProgramMarker[];
  /** 選んだ場所へ移動する。continued は、同じドラッグの続きかどうか。 */
  onMove: (seconds: number, continued?: boolean) => void;
  /** 動画とのずれを秒単位で直す。 */
  onNudge: (seconds: number) => void;
  canUndoMove: boolean;
  onUndoMove: () => void;
}

/**
 * 1秒は動画とのずれを直す操作で、押し終わった位置を合った点として扱う。
 * 5秒は見返しにも使うため、ただの移動にする。
 */
const STEPS = [
  { seconds: -5, title: "5秒戻す", kind: "move" },
  { seconds: -1, title: "1秒戻して、動画とのずれを直す", kind: "nudge" },
  { seconds: 1, title: "1秒進めて、動画とのずれを直す", kind: "nudge" },
  { seconds: 5, title: "5秒進める", kind: "move" },
] as const;

/** 再生・停止と、再生位置を動かす操作。 */
export function ReplayTransportControls({
  durationSeconds,
  position,
  replayTime,
  playing,
  onTogglePlaying,
  activityCounts,
  segments,
  markers,
  onMove,
  onNudge,
  canUndoMove,
  onUndoMove,
}: ReplayTransportControlsProps) {
  const disabled = durationSeconds === undefined;
  return (
    <>
      <div className="archive-replay-window__controls">
        <Button onClick={onTogglePlaying} disabled={disabled}>
          {playing ? <Pause size={15} /> : <Play size={15} />}
          {playing ? "停止" : "再生"}
        </Button>
        <Button
          className="archive-replay-window__secondary-button"
          onClick={() => onMove(0)}
          disabled={disabled}
        >
          <RotateCcw size={15} />
          最初から
        </Button>
        <div
          className="archive-replay-window__steps"
          role="group"
          aria-label="再生位置を少し動かす"
        >
          {STEPS.map(({ seconds, title, kind }) => (
            <Button
              key={seconds}
              className="archive-replay-window__step-button"
              title={title}
              onClick={() => (kind === "nudge" ? onNudge(seconds) : onMove(position + seconds))}
              disabled={disabled}
            >
              {seconds > 0 ? "+" : "-"}
              {Math.abs(seconds)}秒
            </Button>
          ))}
        </div>
        <Button
          className="archive-replay-window__secondary-button"
          title="最後の移動を取り消し、動画とのずれを移動前へ戻す"
          onClick={onUndoMove}
          disabled={!canUndoMove}
        >
          <Undo2 size={15} />
          移動前に戻る
        </Button>
        <span className="archive-replay-window__position">
          {disabled ? "" : `${formatReplayDuration(position)} / `}
          実況時刻 {replayTime}
        </span>
      </div>

      <div className="archive-replay-window__seek-row">
        <ReplaySeekTrack
          durationSeconds={durationSeconds}
          position={position}
          activityCounts={activityCounts}
          segments={segments}
          markers={markers}
          onSeek={onMove}
        />
      </div>
    </>
  );
}
