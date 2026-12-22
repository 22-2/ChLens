import type { ArchiveReplayTimeline } from "../archive-replay";
import { extractCmPostFeatures } from "./post-features";
import type { CmPostFeatures } from "./types";

/** 推定・書き出し・確認済みの回の記録が同じ特徴を使うよう、ログからの抽出を一か所にまとめる。 */
export function extractTimelineCmFeatures(timeline: ArchiveReplayTimeline): CmPostFeatures[] {
  return timeline.comments.map((comment) =>
    extractCmPostFeatures(comment.replayOffsetSeconds, comment.text, {
      authorId: comment.id,
      series: comment.sourceThreadUrl,
    }),
  );
}
