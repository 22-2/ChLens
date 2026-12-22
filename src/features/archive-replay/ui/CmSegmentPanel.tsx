import { useState } from "react";
import { Button } from "src/view/browser/ui/Button";

import type { ArchiveReplayTimelineComment } from "../domain/archive-replay";
import {
  checkCmTotals,
  createStreamLengthConstraint,
  parseStreamDuration,
} from "../domain/cm-estimation/total-check";
import {
  type CmEstimationMethod,
  type CmSegment,
  DEFAULT_CM_ESTIMATION_PARAMS,
} from "../domain/cm-estimation/types";
import { isCmProposalCandidate } from "../domain/cm-proposal";
import { formatReplayDuration } from "./archive-replay-window-helpers";
import { describeCmSegmentReasons } from "./cm-segment-reasons";

interface Props {
  duration: number;
  segments: readonly CmSegment[];
  /** 推定方式。切り替えても承認・却下・手動の区間は保持される。 */
  method?: CmEstimationMethod;
  setMethod?: (method: CmEstimationMethod) => void;
  /** 確定した配信版の長さを改善版の区間選択へ渡す。null は未入力・不正な値。 */
  setStreamSeconds?: (seconds: number | null) => void;
  position: number;
  comments: readonly ArchiveReplayTimelineComment[];
  add: (start: number, end: number) => void;
  remove: (id: string) => void;
  approveAll: () => void;
  update: (
    id: string,
    changes: Partial<Pick<CmSegment, "status" | "startSeconds" | "endSeconds">>,
  ) => void;
}

export function CmSegmentPanel({
  duration,
  segments,
  method,
  setMethod,
  setStreamSeconds,
  position,
  comments,
  update,
  add,
  remove,
  approveAll,
}: Props) {
  const [streamInput, setStreamInput] = useState("");
  const [showReference, setShowReference] = useState(false);
  const proposalCount = segments.filter((segment) =>
    isCmProposalCandidate(segment, DEFAULT_CM_ESTIMATION_PARAMS.proposalMinConfidence),
  ).length;
  // 承認・却下した区間は、確信度が低くても操作結果を見失わないよう常に表示する。
  const isReference = (segment: CmSegment) =>
    segment.status === "candidate" &&
    !isCmProposalCandidate(segment, DEFAULT_CM_ESTIMATION_PARAMS.proposalMinConfidence);
  const referenceCount = segments.filter(isReference).length;
  const stream = parseStreamDuration(streamInput);
  const constraint = stream === null ? null : createStreamLengthConstraint(duration, stream);
  const check = constraint ? checkCmTotals(segments, [constraint])[0] : null;
  return (
    <details className="archive-replay-window__cm-panel">
      <summary>
        CM候補（全{segments.length}件：提案{proposalCount}件・参考{referenceCount}件）
      </summary>
      <p>候補は推定です。区間を確認してから承認してください。</p>
      {method && setMethod ? (
        <label className="archive-replay-window__field">
          推定方式
          <select
            value={method}
            onChange={(event) => setMethod(event.currentTarget.value as CmEstimationMethod)}
          >
            <option value="baseline">基準版</option>
            <option value="evidence">改善版（比較用）</option>
          </select>
        </label>
      ) : null}
      <p>
        提案候補 {proposalCount}件 / 参考候補 {referenceCount}件
        {referenceCount > 0 ? "（参考候補は根拠が弱く、一括承認の対象外です）" : ""}
      </p>
      <label className="archive-replay-window__field">
        配信版の長さ（分:秒）
        <input
          value={streamInput}
          onChange={(event) => setStreamInput(event.currentTarget.value)}
          // 入力途中の「2」「24」も有効な秒数になるため、入力欄を離れたときに確定して推定し直す。
          onBlur={() => setStreamSeconds?.(constraint ? stream : null)}
          placeholder="例: 24:00"
        />
      </label>
      {streamInput && !constraint ? <p role="alert">配信版の長さを確認してください。</p> : null}
      {check ? (
        <p>
          配信版 {formatReplayDuration(stream!)}・CM合計との差 {Math.round(check.differenceSeconds)}
          秒{referenceCount > 0 ? "（参考候補を含む）" : ""}
          {Math.abs(check.differenceSeconds) > check.constraint.toleranceSeconds
            ? "（許容幅を超過）"
            : ""}
        </p>
      ) : null}
      <Button
        className="archive-replay-window__secondary-button"
        onClick={() =>
          add(
            Math.max(0, Math.min(duration - Math.min(1, duration), Math.floor(position))),
            Math.min(duration, Math.max(0, Math.floor(position)) + 15),
          )
        }
      >
        現在位置から区間を追加
      </Button>{" "}
      <Button className="archive-replay-window__secondary-button" onClick={approveAll}>
        提案候補をまとめて承認
      </Button>
      {referenceCount > 0 ? (
        <Button
          className="archive-replay-window__secondary-button"
          aria-expanded={showReference}
          onClick={() => setShowReference((current) => !current)}
        >
          参考候補を{showReference ? "隠す" : "表示"}（{referenceCount}件）
        </Button>
      ) : null}
      {segments.length === 0 ? (
        <p>候補はありません。</p>
      ) : (
        <ul>
          {segments.map((segment) => (
            <li key={segment.id} hidden={isReference(segment) && !showReference}>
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
              {(["startSeconds", "endSeconds"] as const).map((field) => (
                <span key={field}>
                  <label>
                    {field === "startSeconds" ? "開始秒" : "終了秒"}
                    <input
                      type="number"
                      min={0}
                      max={duration}
                      step={1}
                      key={`${field}-${segment[field]}`}
                      defaultValue={Math.round(segment[field])}
                      onBlur={(event) => {
                        const value = Number(event.currentTarget.value);
                        const start = field === "startSeconds" ? value : segment.startSeconds;
                        const end = field === "endSeconds" ? value : segment.endSeconds;
                        if (
                          event.currentTarget.value !== "" &&
                          Number.isFinite(value) &&
                          start >= 0 &&
                          start < end &&
                          end <= duration
                        )
                          update(segment.id, { [field]: value });
                        else event.currentTarget.value = String(Math.round(segment[field]));
                      }}
                    />
                  </label>
                  <Button
                    className="archive-replay-window__secondary-button"
                    onClick={() => {
                      const value = Math.round(position);
                      if (
                        value >= 0 &&
                        value <= duration &&
                        (field === "startSeconds"
                          ? value < segment.endSeconds
                          : value > segment.startSeconds)
                      )
                        update(segment.id, { [field]: value });
                    }}
                  >
                    現在位置にする
                  </Button>
                </span>
              ))}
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
              <Button
                className="archive-replay-window__secondary-button"
                onClick={() => remove(segment.id)}
              >
                削除
              </Button>
              <details>
                <summary>周辺を見る</summary>
                <dl className="archive-replay-window__cm-reasons">
                  {describeCmSegmentReasons(segment.reasons).map((group) => (
                    <div key={group.label}>
                      <dt>{group.label}</dt>
                      <dd>{group.items.join("・")}</dd>
                    </div>
                  ))}
                </dl>
                <p>
                  投稿は実際の境界より遅れて届く場合があります。レスを押すと近い境界に設定します。
                </p>
                <ul>
                  {comments
                    .filter(
                      (comment) =>
                        Math.abs(comment.replayOffsetSeconds - segment.startSeconds) <= 30 ||
                        Math.abs(comment.replayOffsetSeconds - segment.endSeconds) <= 30,
                    )
                    .map((comment) => {
                      const value = Math.round(comment.replayOffsetSeconds);
                      const field =
                        Math.abs(value - segment.startSeconds) <=
                        Math.abs(value - segment.endSeconds)
                          ? "startSeconds"
                          : "endSeconds";
                      const valid =
                        field === "startSeconds"
                          ? value < segment.endSeconds
                          : value > segment.startSeconds;
                      return (
                        <li key={`${comment.sourceThreadUrl}-${comment.responseNumber}`}>
                          <button
                            type="button"
                            disabled={!valid}
                            onClick={() => update(segment.id, { [field]: value })}
                          >
                            {formatReplayDuration(value)} {comment.text}
                          </button>
                        </li>
                      );
                    })}
                </ul>
              </details>
            </li>
          ))}
        </ul>
      )}
    </details>
  );
}
