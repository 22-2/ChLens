import { useState } from "react";
import { Button } from "src/view/browser/ui/Button";

import type { ArchiveReplayTimeline } from "../domain/archive-replay";
import {
  anonymizeCmPostFeatures,
  extractCmPostFeatures,
} from "../domain/cm-estimation/post-features";
import type { CmSegment, CmTotalConstraint } from "../domain/cm-estimation/types";

interface Props {
  timeline: ArchiveReplayTimeline;
  position: number;
  segments: readonly CmSegment[];
  constraints: readonly CmTotalConstraint[];
  add: (start: number, end: number) => void;
}

export function CmRecordingControls({ timeline, position, segments, constraints, add }: Props) {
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
          const data = {
            // 版3: アイキャッチ・後半の開始・パートへの感想を分けて残す。
            // 版2の part からは発言の種類を復元できないため、推定では弱い根拠として扱う。
            version: 3,
            durationSeconds: timeline.durationSeconds,
            posts: anonymizeCmPostFeatures(
              timeline.comments.map((comment) =>
                extractCmPostFeatures(comment.replayOffsetSeconds, comment.text, {
                  authorId: comment.id,
                  series: comment.sourceThreadUrl,
                }),
              ),
            ),
            segments: segments
              .filter((segment) => segment.status === "approved")
              .map(({ startSeconds, endSeconds }) => ({ startSeconds, endSeconds })),
            constraints,
          };
          // 本文・実際のID・URL・スレ名を含めず、正解データを安全に評価へ渡せるようにする。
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
