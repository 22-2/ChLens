import {
  type BroadcastSlot,
  pickWork,
  type ProgramWork,
  toBroadcastSlots,
} from "../domain/broadcast-schedule";
import { guessJikkyoChannel } from "../domain/jikkyo-channels";
import type { CollectionWindow } from "../domain/thread-collection/collection-window";
import {
  DEFAULT_THREAD_COLLECTION_PARAMS,
  type ThreadCollectionCandidate,
} from "../domain/thread-collection/types";
import { findReplayThreads, isLikelyReplayThread } from "./find-replay-threads";
import { fetchSyoboiBroadcasts, searchSyoboiWorks } from "./syoboi-source";

/** 放送が局ごとに違う日でも、実況スレを探す回数を抑えるための上限。 */
const MAX_SLOTS = 3;

export interface PrepareReplayRequest {
  name: string;
  episode: number;
  /** 候補から選んだ作品。省略すると名前から決める。 */
  work?: ProgramWork;
}

export interface PreparedReplay {
  work: ProgramWork;
  episode: number;
  /** ニコニコ実況の目印を探す局。 */
  channelId: string;
  /** 放送枠の開始（epochミリ秒）と長さ。 */
  startAt: number;
  durationSeconds: number;
  threads: readonly ThreadCollectionCandidate[];
  /** 実況スレの一部を調べられなかったときの説明。 */
  notices: readonly string[];
}

export type PrepareReplayResult =
  | { status: "ready"; replay: PreparedReplay }
  | { status: "choose-work"; works: readonly ProgramWork[] }
  | { status: "not-found"; message: string };

export type PrepareReplayStage = "schedule" | "threads";

export interface PrepareReplayOptions {
  signal?: AbortSignal;
  onStage?: (stage: PrepareReplayStage) => void;
}

/**
 * 作品名と話数から、再生に使う放送時刻・局・実況スレをそろえる。
 *
 * 画面の状態に触れず、引数を受けて結果を返す。画面のボタンのほか、外部からの操作
 * （docs/plans/external-control-plan.md）からも同じ処理を呼べるようにするため。
 */
export async function prepareReplay(
  { name, episode, work: chosenWork }: PrepareReplayRequest,
  { signal, onStage }: PrepareReplayOptions = {},
): Promise<PrepareReplayResult> {
  onStage?.("schedule");
  let work = chosenWork;
  if (!work) {
    const works = await searchSyoboiWorks(name, { signal });
    if (works.length === 0) {
      return {
        status: "not-found",
        message: `「${name}」に一致する作品が番組データにありません。作品名を確認してください。`,
      };
    }
    const picked = pickWork(works, name);
    if ("candidates" in picked) return { status: "choose-work", works: picked.candidates };
    work = picked.work;
  }

  const slots = toBroadcastSlots(await fetchSyoboiBroadcasts(work.id, episode, { signal }));
  if (slots.length === 0) {
    return {
      status: "not-found",
      message: `「${work.title}」第${episode}話の放送が、ニコニコ実況のある局に見つかりません。話数を確認してください。`,
    };
  }

  onStage?.("threads");
  const notices = new Set<string>();
  for (const slot of slots.slice(0, MAX_SLOTS)) {
    const found = await findSlotThreads(slot, name, work, signal);
    if (found.threads.length > 0) {
      return {
        status: "ready",
        replay: {
          work,
          episode,
          channelId: chooseChannel(slot, found.threads),
          startAt: slot.startAt,
          durationSeconds: (slot.endAt - slot.startAt) / 1_000,
          threads: found.threads,
          notices: found.notices,
        },
      };
    }
    for (const notice of found.notices) notices.add(notice);
    // 索引を読めないまま次の放送を探すと、断られた相手へ要求を重ねることになる。
    if (found.archiveFailed) return { status: "not-found", message: found.notices.join("") };
  }
  return {
    status: "not-found",
    message: [
      `「${work.title}」第${episode}話の実況スレが見つかりません。スレ名に使われる略称で試すか、「過去スレを検索」で探してください。`,
      // 一部を調べられなかっただけのときに、スレがないと受け取られないようにする。
      ...notices,
    ].join(""),
  };
}

/** 入力した名前でスレを探し、なければ番組データの正式な題名で探し直す。 */
async function findSlotThreads(
  slot: BroadcastSlot,
  name: string,
  work: ProgramWork,
  signal: AbortSignal | undefined,
) {
  const range: CollectionWindow = {
    // 実況スレは放送の前に立つ。
    startSeconds: slot.startAt / 1_000 - DEFAULT_THREAD_COLLECTION_PARAMS.beforeSeconds,
    endSeconds: slot.endAt / 1_000,
  };
  const search = async (query: string) => {
    const { candidates, notices, archiveFailed } = await findReplayThreads(query, range, {
      signal,
    });
    return { threads: candidates.filter(isLikelyReplayThread), notices, archiveFailed };
  };
  // スレ名には略称が多く使われるため、利用者が入力した名前を先に試す。
  const byName = await search(name);
  if (byName.threads.length > 0 || byName.archiveFailed || work.title === name) return byName;
  return search(work.title);
}

/** スレ名に局名があればその局、なければ同時放送の先頭の局を使う。 */
function chooseChannel(slot: BroadcastSlot, threads: readonly ThreadCollectionCandidate[]): string {
  const guessed = guessJikkyoChannel(threads.map(({ listing }) => listing.title));
  return guessed && slot.channelIds.includes(guessed) ? guessed : slot.channelIds[0];
}
