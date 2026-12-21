import { findCreatedThread } from "src/features/write/browser/created-thread";
import type { IThread } from "src/service-container/interfaces";
import { describe, expect, it } from "vite-plus/test";

function thread(title: string, createdAt: number, id: number): IThread {
  return { url: `https://example.com/test/read.cgi/board/${id}/`, title, resCount: 1, createdAt };
}

const submittedAt = 1_700_000_000_000;

describe("スレ立て後の一覧から立てたスレを探す", () => {
  it("同じタイトルで送信後に立ったスレのうち、いちばん新しいものを選ぶ", () => {
    const threads = [
      thread("スレタイ", submittedAt - 24 * 60 * 60 * 1000, 1),
      thread("スレタイ", submittedAt + 1_000, 2),
      thread("別のスレ", submittedAt + 2_000, 3),
    ];
    expect(findCreatedThread(threads, "スレタイ", submittedAt)?.url).toBe(threads[1].url);
  });

  it("文字参照と空白の違いを無視して照合する", () => {
    const threads = [thread("A &amp; B　part1", submittedAt, 1)];
    expect(findCreatedThread(threads, "A & B part1", submittedAt)).toBe(threads[0]);
  });

  it("送信より前に立った同名スレしかなければ見つからない扱いにする", () => {
    const threads = [thread("スレタイ", submittedAt - 60 * 60 * 1000, 1)];
    expect(findCreatedThread(threads, "スレタイ", submittedAt)).toBeNull();
  });
});
