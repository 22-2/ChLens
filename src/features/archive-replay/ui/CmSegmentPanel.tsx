import { useState } from "react";
import { Button } from "src/view/browser/ui/Button";

import {
  checkCmTotals,
  createStreamLengthConstraint,
  parseStreamDuration,
} from "../domain/cm-estimation/total-check";
import type { CmSegment } from "../domain/cm-estimation/types";
import { formatReplayDuration } from "./archive-replay-window-helpers";

interface Props {
  duration: number;
  segments: readonly CmSegment[];
  update: (
    id: string,
    changes: Partial<Pick<CmSegment, "status" | "startSeconds" | "endSeconds">>,
  ) => void;
}

export function CmSegmentPanel({ duration, segments, update }: Props) {
  const [streamInput, setStreamInput] = useState("");
  const stream = parseStreamDuration(streamInput);
  const constraint = stream === null ? null : createStreamLengthConstraint(duration, stream);
  const check = constraint ? checkCmTotals(segments, [constraint])[0] : null;
  return (
    <details className="archive-replay-window__cm-panel">
      <summary>CM候補（{segments.length}件）</summary>
      <p>候補は推定です。区間を確認してから承認してください。</p>
      <label className="archive-replay-window__field">
        配信版の長さ（分:秒）
        <input
          value={streamInput}
          onChange={(event) => setStreamInput(event.currentTarget.value)}
          placeholder="例: 24:00"
        />
      </label>
      {streamInput && !constraint ? <p role="alert">配信版の長さを確認してください。</p> : null}
      {check ? (
        <p>
          配信版 {formatReplayDuration(stream!)}・CM合計との差 {Math.round(check.differenceSeconds)}
          秒
          {Math.abs(check.differenceSeconds) > check.constraint.toleranceSeconds
            ? "（許容幅を超過）"
            : ""}
        </p>
      ) : null}
      {segments.length === 0 ? (
        <p>候補はありません。</p>
      ) : (
        <ul>
          {segments.map((segment) => (
            <li key={segment.id}>
              <span>
                {formatReplayDuration(segment.startSeconds)}〜
                {formatReplayDuration(segment.endSeconds)}（
                {segment.status === "approved"
                  ? "承認済み"
                  : segment.status === "rejected"
                    ? "却下"
                    : "候補"}
                ）
              </span>{" "}
              <Button
                className="archive-replay-window__secondary-button"
                onClick={() => update(segment.id, { status: "approved" })}
              >
                承認
              </Button>{" "}
              <Button
                className="archive-replay-window__secondary-button"
                onClick={() => update(segment.id, { status: "rejected" })}
              >
                違う
              </Button>
            </li>
          ))}
        </ul>
      )}
    </details>
  );
}
