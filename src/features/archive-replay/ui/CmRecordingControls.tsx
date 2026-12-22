import { useState } from "react";
import { Button } from "src/view/browser/ui/Button";

import type { ArchiveReplayTimeline } from "../domain/archive-replay";
import {
  type CmExportSource,
  createCmExportedRecord,
} from "../domain/cm-estimation/exported-record";
import { extractTimelineCmFeatures } from "../domain/cm-estimation/timeline-features";
import type { CmSegment, CmTotalConstraint } from "../domain/cm-estimation/types";

interface Props {
  timeline: ArchiveReplayTimeline;
  position: number;
  segments: readonly CmSegment[];
  constraints: readonly CmTotalConstraint[];
  /** 書き出した記録で、辞書ありの推定も再現するために添える。 */
  dictionaries: CmExportSource["dictionaries"];
  add: (start: number, end: number) => void;
}

export function CmRecordingControls({
  timeline,
  position,
  segments,
  constraints,
  dictionaries,
  add,
}: Props) {
  const [start, setStart] = useState<number | null>(null);
  const basePosition = Math.max(0, Math.min(timeline.durationSeconds, position));
  return (
    <>
      {start === null ? (
        <Button
          className="archive-replay-window__secondary-button"
          disabled={basePosition >= timeline.durationSeconds}
          onClick={() => setStart(basePosition)}
        >
          ここからCMを記録
        </Button>
      ) : (
        <Button
          className="archive-replay-window__secondary-button"
          disabled={basePosition <= start}
          onClick={() => {
            add(start, basePosition);
            setStart(null);
          }}
        >
          ここまでCMを記録
        </Button>
      )}
      <Button
        className="archive-replay-window__secondary-button"
        onClick={() => {
          const data = createCmExportedRecord({
            durationSeconds: timeline.durationSeconds,
            posts: extractTimelineCmFeatures(timeline),
            segments: segments.filter((segment) => segment.status === "approved"),
            constraints,
            dictionaries,
          });
          const url = URL.createObjectURL(
            new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }),
          );
          const link = document.createElement("a");
          link.href = url;
          link.download = "cm-training-data.json";
          link.click();
          setTimeout(() => URL.revokeObjectURL(url), 0);
        }}
      >
        CM記録を書き出す
      </Button>
    </>
  );
}
