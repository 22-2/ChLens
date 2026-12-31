// @vitest-environment node
import {
  type AutoNextThreadMode,
  findGrowingSeriesThread,
  findMainstreamThreadMatch,
  findNextThreadMatch,
} from "src/features/next-thread/domain/next-thread-search";
import type { IThread } from "src/service-container/interfaces";
import { describe, expect, it } from "vite-plus/test";

const MODES: AutoNextThreadMode[] = ["balanced", "aggressive"];
const NOW = 1_700_001_000_000;
const RESPONSE_LIMIT = 1000;

function createThread(title: string, resCount: number, ageSeconds: number): IThread {
  const createdAt = NOW - ageSeconds * 1000;
  return {
    title,
    url: `https://example.com/test/read.cgi/live/${createdAt / 1000}/`,
    resCount,
    createdAt,
    ng: undefined,
    highlight: undefined,
    isNet: null,
    readState: undefined,
    threadNumber: undefined,
  };
}

describe.each(MODES)("同じ番号のスレが複数あるときの次スレ判定（%s）", (mode) => {
  const current = createThread("【架空局】年末歌合戦 ★63【歌手A】", 1000, 489);
  const pick = (threads: readonly IThread[], responseMessages: readonly string[] = []) =>
    findNextThreadMatch(threads, current, {
      mode,
      responseLimit: RESPONSE_LIMIT,
      responseMessages,
      now: NOW,
    })?.thread.url;

  it("副題まで一致する過疎スレより、人が集まっている副題違いのスレを選ぶ", () => {
    const deserted = createThread("【架空局】年末歌合戦 ★64【歌手A】", 2, 101);
    const active = createThread("【架空局】年末歌合戦 ★64【歌手B】", 260, 398);

    expect(pick([deserted, active])).toBe(active.url);
    expect(pick([active, deserted])).toBe(active.url);
  });

  it("副題のないスレでも、人が集まっていれば選ぶ", () => {
    const deserted = createThread("【架空局】年末歌合戦 ★64【歌手A】", 2, 101);
    const active = createThread("【架空局】年末歌合戦 ★64", 130, 90);

    expect(pick([deserted, active])).toBe(active.url);
  });

  it("勢いに差がなければ、題名の近いスレを選ぶ", () => {
    const sameSubtitle = createThread("【架空局】年末歌合戦 ★64【歌手A】", 100, 120);
    const otherSubtitle = createThread("【架空局】年末歌合戦 ★64【歌手B】", 120, 120);

    expect(pick([sameSubtitle, otherSubtitle])).toBe(sameSubtitle.url);
  });

  it("副題違いのスレが同点でも、移動を見送らずに1本へ決める", () => {
    const quiet = createThread("【架空局】年末歌合戦 ★64【歌手B】", 20, 200);
    const active = createThread("【架空局】年末歌合戦 ★64【歌手C】", 90, 210);

    expect(pick([quiet, active])).toBe(active.url);
  });

  it("本文で案内された直後のスレは、まだ書き込みが少なくても優先する", () => {
    const announced = createThread("【架空局】年末歌合戦 ★64【歌手B】", 1, 10);
    const early = createThread("【架空局】年末歌合戦 ★64【歌手C】", 40, 300);

    expect(pick([announced, early], [`次スレ ${announced.url}`])).toBe(announced.url);
  });

  it("番組名が違うスレは、番号が同じで勢いがあっても選ばない", () => {
    const deserted = createThread("【架空局】年末歌合戦 ★64【歌手A】", 2, 101);
    const otherShow = createThread("【架空局】年末格闘大会 ★64【歌手A】", 500, 300);

    expect(pick([deserted, otherShow])).toBe(deserted.url);
  });
});

describe("次の番号のスレが放置されているときの判定", () => {
  const current = createThread("【架空局】年末歌合戦 ★58【歌手A】", 1000, 676);
  const pick = (threads: readonly IThread[]) =>
    findNextThreadMatch(threads, current, {
      mode: "aggressive",
      responseLimit: RESPONSE_LIMIT,
      now: NOW,
    })?.thread.url;

  it("積極判定では、放置された次の番号を飛ばして人が集まっている番号へ移る", () => {
    const deserted = createThread("【架空局】年末歌合戦 ★59【歌手B】", 3, 282);
    const active = createThread("【架空局】年末歌合戦 ★60【歌手B】", 300, 52);

    expect(pick([deserted, active])).toBe(active.url);
  });

  it("次の番号に人がいるうちと、立った直後は番号を飛ばさない", () => {
    const ahead = createThread("【架空局】年末歌合戦 ★60【歌手B】", 300, 52);
    const inhabited = createThread("【架空局】年末歌合戦 ★59【歌手B】", 20, 282);
    const fresh = createThread("【架空局】年末歌合戦 ★59【歌手B】", 1, 10);

    expect(pick([inhabited, ahead])).toBe(inhabited.url);
    expect(pick([fresh, ahead])).toBe(fresh.url);
  });
});

describe.each(MODES)("過疎スレへ入ったあとの本流の判定（%s）", (mode) => {
  const previous = createThread("【架空局】年末歌合戦 ★63【歌手A】", 1000, 600);
  const deserted = createThread("【架空局】年末歌合戦 ★64【歌手A】", 2, 130);
  const find = (candidate: IThread, additions: number) =>
    findMainstreamThreadMatch([deserted, candidate], {
      responseLimit: RESPONSE_LIMIT,
      originalThreadUrl: previous.url,
      originalThreadTitle: previous.title,
      currentThreadUrl: deserted.url,
      mode,
      previousThreads: [deserted, { ...candidate, resCount: candidate.resCount - additions }],
      previousObservedAt: NOW - 5_000,
      now: NOW,
    })?.thread.url;

  it("副題が違っても、同じ番号の伸びているスレを本流とみなす", () => {
    const active = createThread("【架空局】年末歌合戦 ★64【歌手B】", 300, 420);

    expect(find(active, 20)).toBe(active.url);
    expect(find(active, 0)).toBeUndefined();
  });

  it("番号の戻るスレや、番組名の違うスレは本流とみなさない", () => {
    expect(find(createThread("【架空局】年末歌合戦 ★63【歌手B】", 300, 420), 20)).toBeUndefined();
    expect(find(createThread("【架空局】年末格闘大会 ★64", 300, 420), 20)).toBeUndefined();
  });
});

describe("次の番号がまだないときの移動先", () => {
  const current = createThread("【架空局】年末歌合戦 ★62【歌手A】", 1000, 181);
  const find = (threads: readonly IThread[], baselineThreads: readonly IThread[]) =>
    findGrowingSeriesThread(threads, current, { baselineThreads, responseLimit: RESPONSE_LIMIT })
      ?.thread.url;
  const grow = (thread: IThread, additions: number): IThread => ({
    ...thread,
    resCount: thread.resCount + additions,
  });

  it("探索の間に伸びた、同じ番号の別スレを選ぶ", () => {
    const split = createThread("【架空局】年末歌合戦 ★62【歌手B】", 120, 191);
    const quiet = createThread("【架空局】年末歌合戦 ★62", 400, 170);

    expect(find([quiet, split], [quiet, split])).toBeUndefined();
    expect(find([grow(quiet, 1), grow(split, 16)], [quiet, split])).toBe(split.url);
  });

  it("離席して何スレも進んだ後は、番号が離れていても伸びているスレを選ぶ", () => {
    const later = createThread("【架空局】年末歌合戦 ★68【歌手C】", 300, 60);

    expect(find([grow(later, 12)], [later])).toBe(later.url);
  });

  it("満了したスレ、番号の戻るスレ、番組名の違うスレ、前日の同名スレは選ばない", () => {
    const threads = [
      createThread("【架空局】年末歌合戦 ★62【歌手B】", 990, 191),
      createThread("【架空局】年末歌合戦 ★61【歌手B】", 500, 170),
      createThread("【架空局】年末格闘大会 ★62", 500, 170),
      createThread("【架空局】年末歌合戦 ★62【歌手D】", 500, 86_400),
    ];

    expect(
      find(
        threads.map((thread) => grow(thread, 20)),
        threads,
      ),
    ).toBeUndefined();
  });
});
