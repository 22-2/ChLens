import type { ArchiveReplayTimeline } from "src/features/archive-replay/domain";
import type { ThreadTimeRange } from "src/features/archive-replay/domain/thread-collection/gap-detection";
import { Button } from "src/view/browser/ui/Button";

import { formatCollectionInput } from "./ReplayPreparationDialog";

interface ReplayLoadSummaryProps {
  timeline: ArchiveReplayTimeline;
  titles: readonly string[];
  gaps: readonly ThreadTimeRange[];
  onSearchGap: (gap: ThreadTimeRange) => void;
}

/** 読み込んだスレと件数、投稿が途切れている時間帯を示す。 */
export function ReplayLoadSummary({ timeline, titles, gaps, onSearchGap }: ReplayLoadSummaryProps) {
  return (
    <div className="archive-replay-window__summary">
      {titles.map((title, index) => (
        <span key={`${index}-${title}`}>
          スレ{index + 1}: {title}
        </span>
      ))}
      <span>
        対象{timeline.comments.length}件 / 除外
        {timeline.skipped.length}件
      </span>
      {gaps.map((gap) => (
        <div key={`${gap.startSeconds}-${gap.endSeconds}`}>
          <span>
            {formatCollectionInput(gap.startSeconds).replace("T", " ")}〜
            {formatCollectionInput(gap.endSeconds).replace("T", " ")}{" "}
            の投稿範囲が空いている可能性があります。
          </span>{" "}
          <Button type="button" variant="subtle" onClick={() => onSearchGap(gap)}>
            候補を探し直す
          </Button>
        </div>
      ))}
    </div>
  );
}

interface ReplayLoadStatusProps {
  /** 読み込み中だけ渡す。 */
  progress: { processed: number; total: number } | null;
  problems: readonly string[];
}

/** 読み込みの進み具合と、読み込めなかったスレを示す。 */
export function ReplayLoadStatus({ progress, problems }: ReplayLoadStatusProps) {
  return (
    <>
      {progress ? (
        <p className="archive-replay-window__note" role="status">
          掲示板に負荷をかけないよう、間隔を空けて1本ずつ読み込んでいます（
          {progress.processed}/{progress.total}件）
        </p>
      ) : null}
      {problems.map((problem) => (
        <p
          key={problem}
          className="archive-replay-window__message archive-replay-window__message--warning"
          role="status"
        >
          {problem}
        </p>
      ))}
    </>
  );
}
