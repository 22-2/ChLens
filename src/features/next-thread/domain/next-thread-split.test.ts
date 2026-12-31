// @vitest-environment node
import {
  type AutoNextThreadMode,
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
