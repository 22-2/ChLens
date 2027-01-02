import "./ArchiveReplayWindow.css";

import type { ReplayThreadsLoadResult } from "src/features/archive-replay/browser/load-replay-threads";
import type { CommentCandidate } from "src/features/comment-overlay/domain";
import { projectCommentResponse } from "src/features/comment-overlay/domain";
import type { IThreadDetail } from "src/service-container/interfaces";

import {
  type ArchiveReplaySource,
  type ArchiveReplayTimeline,
  parseArchiveReplayTimestamp,
} from "../domain";
import type { ThreadTimeRange } from "../domain/thread-collection/gap-detection";

export interface ArchiveReplayThreadSelection {
  threadUrl: string;
  responseNumber: number;
  title: string;
}

export function projectThreadComments(thread: IThreadDetail): readonly CommentCandidate[] {
  return thread.res
    .map((response) => projectCommentResponse(response))
    .filter((comment): comment is CommentCandidate => comment !== null);
}

export function createReplaySessionId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

export function formatReplayDuration(seconds: number): string {
  const wholeSeconds = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(wholeSeconds / 3_600);
  const minutes = Math.floor((wholeSeconds % 3_600) / 60);
  const remainder = wholeSeconds % 60;
  return hours > 0
    ? `${hours.toString().padStart(2, "0")}:${minutes.toString().padStart(2, "0")}:${remainder
        .toString()
        .padStart(2, "0")}`
    : `${minutes.toString().padStart(2, "0")}:${remainder.toString().padStart(2, "0")}`;
}

export function formatReplayClock(timestamp: number): string {
  return new Intl.DateTimeFormat("ja-JP", {
    timeZone: "Asia/Tokyo",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).format(new Date(timestamp));
}

/** 記録した回を見分けるための放送日時（日本時間）。 */
export function formatReplayDate(timestamp: number): string {
  return new Intl.DateTimeFormat("ja-JP", {
    timeZone: "Asia/Tokyo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    // hour12: false では、深夜0時の放送が「24:00」と表示される環境がある。
    hourCycle: "h23",
  }).format(new Date(timestamp));
}

export function resolveArchiveReplayThreadSelection(
  timeline: ArchiveReplayTimeline,
  position: number,
  syncOffset: number,
  threadTitles: Readonly<Record<string, string>>,
): ArchiveReplayThreadSelection | null {
  let firstInRange: ArchiveReplayTimeline["comments"][number] | null = null;
  let current: ArchiveReplayTimeline["comments"][number] | null = null;

  for (const comment of timeline.comments) {
    const effectiveOffset = comment.replayOffsetSeconds + syncOffset;
    if (effectiveOffset < 0 || effectiveOffset > timeline.durationSeconds) continue;
    firstInRange ??= comment;
    if (effectiveOffset <= position) {
      current = comment;
      continue;
    }
    break;
  }

  const selected = current ?? firstInRange;
  if (!selected) return null;

  return {
    threadUrl: selected.sourceThreadUrl,
    responseNumber: selected.responseNumber,
    title: threadTitles[selected.sourceThreadUrl] ?? selected.sourceThreadUrl,
  };
}
function readPostTimes(source: ArchiveReplaySource): number[] {
  return source.comments.flatMap(({ date }) => parseArchiveReplayTimestamp(date ?? "") ?? []);
}

/** 読み込んだログの最初の投稿時刻（epochミリ秒）。読み取れる日時がなければnull。 */
export function findEarliestPostTime(sources: readonly ArchiveReplaySource[]): number | null {
  const earliest = sources.flatMap(readPostTimes).reduce((a, b) => Math.min(a, b), Infinity);
  return Number.isFinite(earliest) ? earliest : null;
}

/** 各スレの最初と最後の投稿時刻。日時を読み取れないスレは除く。 */
export function getThreadTimeRanges(sources: readonly ArchiveReplaySource[]): ThreadTimeRange[] {
  return sources.flatMap((source) => {
    const seconds = readPostTimes(source).map((time) => time / 1_000);
    if (seconds.length === 0) return [];
    return [
      {
        startSeconds: seconds.reduce((a, b) => Math.min(a, b)),
        endSeconds: seconds.reduce((a, b) => Math.max(a, b)),
      },
    ];
  });
}

/** 読み込めなかったスレを、理由と次にできることが分かる文にする。 */
export function describeLoadProblems({
  threads,
  failures,
  rateLimited,
  cancelled,
}: ReplayThreadsLoadResult): readonly string[] {
  const problems = [
    ...failures.map(({ threadUrl, message }) => `取得失敗: ${threadUrl}: ${message}`),
    ...threads.flatMap(({ threadUrl, staleReason }) =>
      staleReason === undefined
        ? []
        : [`最新のログを取得できず、保存済みのログを使いました: ${threadUrl}`],
    ),
  ];
  if (rateLimited.length > 0) {
    problems.push(
      `掲示板のアクセス制限のため、${rateLimited.length}件を読み込めませんでした。` +
        `しばらく待ってから、もう一度読み込んでください: ${rateLimited.join("、")}`,
    );
  }
  if (cancelled.length > 0) {
    problems.push(
      `読み込みを止めたため、${cancelled.length}件は未取得です: ${cancelled.join("、")}`,
    );
  }
  return problems;
}
