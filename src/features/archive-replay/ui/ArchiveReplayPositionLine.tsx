import { parseArchiveReplayTimestamp } from "../domain";

export function getReplayBoundaryIndex(
  responses: readonly { num: number; date?: string }[],
  playbackAt: number | undefined,
  responseNumber: number,
): number {
  // NGや絞り込みで対象レスが消えても、表示中のレス間に再生時刻を置く。
  let boundary = 0;
  responses.forEach((response, index) => {
    const timestamp = parseArchiveReplayTimestamp(response.date ?? "");
    if (
      playbackAt !== undefined && timestamp !== null
        ? timestamp <= playbackAt
        : response.num <= responseNumber
    )
      boundary = index + 1;
  });
  return boundary;
}

/** 再生位置の線。画面を線へ動かす処理は、線が描画範囲の外でも働くよう useReplayAutoScroll が持つ。 */
export function ArchiveReplayPositionLine({ playbackAt }: { playbackAt?: number }) {
  const clock =
    playbackAt === undefined
      ? ""
      : new Intl.DateTimeFormat("ja-JP", {
          timeZone: "Asia/Tokyo",
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
          hour12: false,
        }).format(new Date(playbackAt));
  return (
    <div
      className="thread-page__replay-position"
      role="separator"
      aria-label={`過去実況の再生位置 ${clock}`}
    >
      <span>再生位置 {clock}</span>
    </div>
  );
}
