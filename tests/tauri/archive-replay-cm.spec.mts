import { readFile } from "node:fs/promises";

import type { Locator, Page } from "@playwright/test";

import { expect, type TauriApp, test } from "./fixtures.mjs";

const TITLE = "架空実況 CM確認用";

interface FictionalPost {
  seconds: number;
  text: string;
}

/** 指定した間隔で雑談を並べる。同じ文の集中と区別するため、本文はすべて変える。 */
function chatter(from: number, to: number, perSecond: number): FictionalPost[] {
  const count = Math.floor((to - from) * perSecond);
  return Array.from({ length: count }, (_, index) => {
    const seconds = from + index / perSecond;
    return { seconds, text: `架空の感想 その${Math.round(seconds * 10)}` };
  });
}

const say = (seconds: number, texts: readonly string[]): FictionalPost[] =>
  texts.map((text, index) => ({ seconds: seconds + index * 0.5, text }));

/** 300〜360秒はCMの発言、600〜660秒はアイキャッチと後半の開始で挟まれたCM。 */
const POSTS = [
  ...chatter(0, 300, 2),
  ...say(300, ["CM入った", "CMか", "CM入った"]),
  ...chatter(303, 360, 0.3),
  ...say(360, ["CM明け", "CM明けた"]),
  ...chatter(362, 600, 2),
  ...say(600, ["アイキャッチ", "アイキャッチかわいい", "アイキャッチ"]),
  ...chatter(603, 660, 0.3),
  ...say(660, ["Bパート始まった"]),
  ...chatter(661, 900, 2),
];

/** 投稿は1件ごとに別の人が書いたことにする。day は放送日（2026年10月）。 */
function toDat(posts: readonly FictionalPost[], title = TITLE, day = 2): string {
  const date = `2026/10/${String(day).padStart(2, "0")}(金)`;
  return posts
    .map(({ seconds, text }, index) => {
      const clock = [Math.floor(seconds / 60), Math.floor(seconds % 60)]
        .map((value) => String(value).padStart(2, "0"))
        .join(":");
      const fraction = String(Math.floor((seconds % 1) * 100)).padStart(2, "0");
      return `名無し<>sage<>${date} 12:${clock}.${fraction} ID:fiction${index}<>${text}<>${index === 0 ? title : ""}`;
    })
    .join("\n");
}

async function openReplayWindow(tauri: TauriApp): Promise<Page> {
  const page = tauri.page;
  const replay = await tauri.window("replay");
  await page.getByTitle("メニュー", { exact: true }).click();
  await page.getByRole("button", { name: "コマンドパレット", exact: true }).click();
  await page.getByPlaceholder("コマンドを検索...").fill("過去実況再生を開く");
  await page.getByRole("option", { name: /過去実況再生を開く/u }).click();
  return replay;
}

async function loadThread(replay: Page, threadUrl: string): Promise<void> {
  await replay.getByLabel("実況スレッドURL").fill(threadUrl);
  await replay.getByLabel("再生時間（分）").fill("15");
  await replay.getByRole("button", { name: "スレ一覧を読み込む" }).click();
  await replay.locator(".archive-replay-window__cm-panel > summary").click();
}

/** 候補の行の「開始〜終了（状態）」。 */
const labelsOf = (rows: Locator) => rows.locator("> span:first-child").allInnerTexts();

const boundsOf = async (row: Locator) => ({
  startSeconds: Number(await row.getByLabel("開始秒").inputValue()),
  endSeconds: Number(await row.getByLabel("終了秒").inputValue()),
});

test("改善版の候補を訂正・承認・却下し、推定し直しても残して書き出せる", async ({
  tauri,
  localBoard,
}) => {
  localBoard.setDat(toDat(POSTS));
  const replay = await openReplayWindow(tauri);
  await loadThread(replay, localBoard.threadUrl);
  const panel = replay.locator(".archive-replay-window__cm-panel");
  // 参考候補は隠した行として残るため、表示中の行だけを数える。
  const rows = panel.locator("> ul > li:not([hidden])");
  const method = panel.getByLabel("推定方式");
  await expect(method).toHaveValue("baseline");
  await method.selectOption("evidence");
  await expect(rows).toHaveCount(2);

  const [spoken, eyecatch] = [rows.nth(0), rows.nth(1)];
  await spoken.getByText("周辺を見る").click();
  await expect(spoken.locator("dl")).toContainText("CM入りの発言");
  await eyecatch.getByText("周辺を見る").click();
  await expect(eyecatch.locator("dl")).toContainText("アイキャッチ");
  await expect(eyecatch.locator("dl")).toContainText("後半の開始への反応");

  // 終了だけを訂正し、開始が動かないことを確かめてから承認する。
  const estimated = await boundsOf(spoken);
  const corrected = { ...estimated, endSeconds: estimated.endSeconds + 8 };
  await spoken.getByLabel("終了秒").fill(String(corrected.endSeconds));
  await spoken.getByLabel("終了秒").press("Tab");
  await expect.poll(() => boundsOf(spoken)).toEqual(corrected);
  await spoken.getByRole("button", { name: "承認", exact: true }).click();
  await eyecatch.getByRole("button", { name: "違う", exact: true }).click();
  await expect(spoken).toContainText("（承認済み）");
  await expect(eyecatch).toContainText("（却下）");
  const decided = await labelsOf(rows);

  // 方式の切り替えと配信版の長さの確定は、どちらも推定をやり直す。
  await method.selectOption("baseline");
  await expect(method).toHaveValue("baseline");
  await expect.poll(() => labelsOf(rows)).toEqual(decided);
  await method.selectOption("evidence");
  const streamLength = panel.getByLabel("配信版の長さ（分:秒）");
  await streamLength.fill("13:00");
  await streamLength.press("Tab");
  await expect(panel.getByText(/配信版 13:00・CM合計との差/u)).toBeVisible();
  await expect.poll(() => labelsOf(rows)).toEqual(decided);

  const downloading = replay.waitForEvent("download");
  await replay.getByRole("button", { name: "CM記録を書き出す" }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toBe("cm-training-data.json");
  const exported = await readFile(await download.path(), "utf8");
  const record = JSON.parse(exported) as { posts: { cues: string[] }[] };
  expect(record).toMatchObject({
    version: 3,
    durationSeconds: 900,
    segments: [corrected],
    constraints: [{ source: "stream-length", totalCmSeconds: 120 }],
  });
  expect(new Set(record.posts.flatMap(({ cues }) => cues))).toEqual(
    new Set(["cm", "return", "eyecatch", "part-start"]),
  );
  // 本文・投稿者ID・スレのURLを、評価用のファイルへ持ち出さない。
  for (const secret of ["架空", "アイキャッチ", "fiction", localBoard.origin]) {
    expect(exported).not.toContain(secret);
  }

  // 再生を止めずに60秒進めて合わせ直すと、その分がCM合計になり、推定をやり直す。
  const position = replay.getByLabel("過去実況の再生位置");
  const positionSeconds = async () => Number(await position.inputValue());
  await position.fill("100");
  await replay.getByRole("button", { name: "再生", exact: true }).click();
  await replay.getByRole("button", { name: "ここで合っている" }).click();
  await position.fill(String((await positionSeconds()) + 60));
  await replay.getByRole("button", { name: "ここで合っている" }).click();
  await expect(replay.getByText("同期点 2件 / 有効なCM合計 1件")).toBeVisible();
  await expect(replay.getByText(/のCM合計 (?:00:59|01:00)/u)).toBeVisible();
  await expect.poll(() => labelsOf(rows)).toEqual(decided);

  // 承認した区間は再生が入った時点で終わりまで飛び、戻すと候補へ戻る。
  await position.fill(String(corrected.startSeconds - 3));
  await expect.poll(positionSeconds).toBeGreaterThanOrEqual(corrected.endSeconds);
  await replay.getByRole("button", { name: "停止", exact: true }).click();
  await replay.getByRole("button", { name: "自動スキップを戻す" }).click();
  await expect(spoken).toContainText("（候補）");
  await expect.poll(positionSeconds).toBeLessThan(corrected.endSeconds);
});

test("確認した2回から作った辞書を、再起動後に別の回の推定へ使い、記録を削除できる", async ({
  tauri,
  localBoard,
}) => {
  const phrase = "架空広告の歌";
  /** CMの始まりに3人が同じ広告へ反応した回。 */
  const confirmedEpisode = (cmStart: number) => [
    ...chatter(0, cmStart, 2),
    ...say(cmStart, ["CM入った", "CMか", "CM入った"]),
    ...say(cmStart + 4, [phrase, phrase, phrase]),
    ...chatter(cmStart + 6, cmStart + 60, 0.3),
    ...say(cmStart + 60, ["CM明け", "CM明けた"]),
    ...chatter(cmStart + 62, 900, 2),
  ];
  // 見る回では、本編のうちに投稿が減ってCM入りの落ち込みが出ず、広告への反応も1人だけにする。
  const target = [
    ...chatter(0, 500, 2),
    ...chatter(500, 580, 1.3),
    ...chatter(580, 660, 0.85),
    ...chatter(660, 800, 0.55),
    ...say(740, [phrase]),
    ...Array.from({ length: 15 }, (_, index) => ({ seconds: 800 + index / 5, text: "本編だ" })),
    ...chatter(803, 900, 2),
  ].sort((a, b) => a.seconds - b.seconds);
  const episodes = [confirmedEpisode(300), confirmedEpisode(420), target].map((posts, index) => {
    const id = `100000010${index}`;
    const title = `架空アニメ #${index + 1} 実況`;
    const thread = localBoard.addLargeThread(1, { id, title });
    localBoard.setDat(toDat(posts, title, 2 + index * 7), id);
    return thread.threadUrl;
  });

  let replay = await openReplayWindow(tauri);
  const dictionary = () => replay.locator(".archive-replay-window__cm-dictionary");
  for (const [index, cmStart] of [300, 420].entries()) {
    await loadThread(replay, episodes[index]);
    const panel = replay.locator(".archive-replay-window__cm-panel");
    await panel.getByLabel("推定方式").selectOption("evidence");
    const row = panel.locator("> ul > li:not([hidden])").first();
    await row.getByLabel("終了秒").fill(String(cmStart + 60));
    await row.getByLabel("終了秒").press("Tab");
    await row.getByLabel("開始秒").fill(String(cmStart));
    await row.getByLabel("開始秒").press("Tab");
    await expect
      .poll(() => boundsOf(row))
      .toEqual({
        startSeconds: cmStart,
        endSeconds: cmStart + 60,
      });
    await row.getByRole("button", { name: "承認", exact: true }).click();

    await dictionary().locator("> summary").click();
    const seriesName = dictionary().getByLabel("作品名");
    // 1回目は入力し、2回目は記録済みの作品名がスレ名から選ばれる。
    if (index === 0) await seriesName.fill("架空アニメ");
    await expect(seriesName).toHaveValue("架空アニメ");
    await dictionary()
      .getByRole("button", { name: "この回を確認済みとして記録（CM 1区間）" })
      .click();
    await expect(dictionary().getByText("この回は記録済みです（CM 1区間）。")).toBeVisible();
  }

  // 記録は端末内に残り、アプリを開き直しても使える。
  await tauri.restart();
  replay = await openReplayWindow(tauri);
  await loadThread(replay, episodes[2]);
  const panel = replay.locator(".archive-replay-window__cm-panel");
  await panel.getByLabel("推定方式").selectOption("evidence");
  await dictionary().locator("> summary").click();
  await expect(dictionary().getByLabel("作品名")).toHaveValue("架空アニメ");
  await expect(dictionary().locator("> summary")).toHaveText("作品の辞書（確認済み2回を使用中）");
  const learned = panel
    .locator("> ul > li:not([hidden])")
    .filter({ hasText: "過去回で広告と確認した文" });
  await expect(learned).toHaveCount(1);
  const bounds = await boundsOf(learned);
  expect(Math.abs(bounds.startSeconds - 736)).toBeLessThanOrEqual(5);
  expect(Math.abs(bounds.endSeconds - 800)).toBeLessThanOrEqual(10);
  await dictionary().scrollIntoViewIfNeeded();
  await replay.screenshot({ path: test.info().outputPath("dictionary.png") });

  const downloading = replay.waitForEvent("download");
  await replay.getByRole("button", { name: "CM記録を書き出す" }).click();
  const exported = await readFile(await (await downloading).path(), "utf8");
  expect(JSON.parse(exported)).toMatchObject({
    dictionaries: [
      { scope: "previous", episodeCount: 2 },
      { scope: "others", episodeCount: 2 },
    ],
  });
  expect(exported).not.toContain("架空");

  const dialogs: string[] = [];
  replay.on("dialog", (dialog) => {
    dialogs.push(dialog.message());
    void dialog.accept();
  });
  await dictionary().getByRole("button", { name: "記録を削除" }).first().click();
  await expect(dictionary().getByText("記録した回（1件）")).toBeVisible();
  expect(dialogs).toEqual([expect.stringContaining("架空アニメ 2026/10/02 12:00")]);
  await expect(dictionary().locator("> summary")).toHaveText("作品の辞書（未使用）");
  await expect(learned).toHaveCount(0);
});
