import { normalizeThreadTitle } from "src/features/next-thread/domain/title-similarity";

import { JIKKYO_CHANNELS } from "./jikkyo-channels";

/** 番組データに載っている作品。 */
export interface ProgramWork {
  id: string;
  title: string;
  shortTitle: string;
  /** 本放送のある作品か。関連番組やラジオを、作品名が似ているだけで選ばないために使う。 */
  isSeries: boolean;
}

/** 番組データに載っている放送1回分。 */
export interface ProgramBroadcast {
  /** しょぼいカレンダーのChID。 */
  channelId: number;
  /** 放送枠の開始と終了（epochミリ秒）。 */
  startAt: number;
  endAt: number;
  isRerun: boolean;
}

/** 同じ時刻の放送をまとめたもの。系列局の同時放送では、実況スレも1組になる。 */
export interface BroadcastSlot {
  startAt: number;
  endAt: number;
  /** ニコニコ実況がある局のチャンネルID。JIKKYO_CHANNELS の並び順。 */
  channelIds: readonly string[];
}

/**
 * 入力した名前の作品を選ぶ。決められないときは選ばず、候補を返して利用者に任せる。
 * 変更理由: 検索は部分一致なので、先頭を選ぶと2期や関連番組を開いてしまう。
 */
export function pickWork(
  works: readonly ProgramWork[],
  name: string,
): { work: ProgramWork } | { candidates: readonly ProgramWork[] } {
  const key = normalizeThreadTitle(name);
  const exact = works.filter(
    ({ title, shortTitle }) =>
      normalizeThreadTitle(title) === key || normalizeThreadTitle(shortTitle) === key,
  );
  if (exact.length === 1) return { work: exact[0] };
  const series = works.filter(({ isSeries }) => isSeries);
  if (exact.length === 0 && series.length === 1) return { work: series[0] };
  return { candidates: exact.length > 0 ? exact : series.length > 0 ? series : works };
}

/** 再放送と、ニコニコ実況がない局だけの放送を除き、同じ時刻ごとに早い順でまとめる。 */
export function toBroadcastSlots(broadcasts: readonly ProgramBroadcast[]): BroadcastSlot[] {
  const slots = new Map<number, { endAt: number; syoboiIds: Set<number> }>();
  for (const { channelId, startAt, endAt, isRerun } of broadcasts) {
    if (isRerun || endAt <= startAt) continue;
    const slot = slots.get(startAt) ?? { endAt, syoboiIds: new Set<number>() };
    slot.endAt = Math.max(slot.endAt, endAt);
    slot.syoboiIds.add(channelId);
    slots.set(startAt, slot);
  }
  return [...slots]
    .map(([startAt, { endAt, syoboiIds }]) => ({
      startAt,
      endAt,
      channelIds: JIKKYO_CHANNELS.filter(
        ({ syoboiId }) => syoboiId !== undefined && syoboiIds.has(syoboiId),
      ).map(({ id }) => id),
    }))
    .filter(({ channelIds }) => channelIds.length > 0)
    .sort((left, right) => left.startAt - right.startAt);
}
