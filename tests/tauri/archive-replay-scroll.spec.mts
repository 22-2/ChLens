import type { Page } from "@playwright/test";

import { expect, type TauriApp, test } from "./fixtures.mjs";

const THREADS = [
  { id: "1000000011", title: "架空実況 前半", startSeconds: 0 },
  { id: "1000000012", title: "架空実況 後半", startSeconds: 300 },
];
/** 1スレ分の長さ。2秒ごとに1レス並べる。 */
const THREAD_SECONDS = 300;

/** 高さの見積もりが外れても線へ着くことを確かめるため、行数の違う本文を混ぜる。 */
function createPosts(startSeconds: number, title: string): string[] {
  return Array.from({ length: THREAD_SECONDS / 2 }, (_, index) => {
    const seconds = startSeconds + index * 2;
    const clock = [Math.floor(seconds / 60), seconds % 60]
      .map((value) => String(value).padStart(2, "0"))
      .join(":");
    const text = [`${seconds}秒の感想`, ...Array.from({ length: index % 5 }, () => "続き")];
    return `名無し<>sage<>2026/10/02(金) 12:${clock}.00 ID:fiction${seconds}<>${text.join("<br>")}<>${index === 0 ? title : ""}`;
  });
}

/** 2本の架空スレを読み込み、アプリ本体に再生位置バーを出す。 */
async function startReplay(
  tauri: TauriApp,
  localBoard: {
    origin: string;
    setThreads: (threads: { id: string; title: string; posts: string[] }[]) => void;
  },
): Promise<Page> {
  localBoard.setThreads(
    THREADS.map(({ id, title, startSeconds }) => ({
      id,
      title,
      posts: createPosts(startSeconds, title),
    })),
  );
  const page = tauri.page;
  const replay = await tauri.window("replay");
  await page.getByTitle("メニュー", { exact: true }).click();
  await page.getByRole("button", { name: "コマンドパレット", exact: true }).click();
  await page.getByPlaceholder("コマンドを検索...").fill("過去実況再生を開く");
  await page.getByRole("option", { name: /過去実況再生を開く/u }).click();
  await replay
    .getByLabel("実況スレッドURL")
    .fill(THREADS.map(({ id }) => `${localBoard.origin}/test/read.cgi/local/${id}/`).join("\n"));
  await replay.getByRole("button", { name: "スレ一覧を読み込む" }).click();
  await expect(replay.getByText("スレ2: 架空実況 後半")).toBeVisible();
  await replay
    .getByRole("combobox", { name: "アプリ本体のスレ画面の追従" })
    .selectOption("position");
  await expect(page.locator(".thread-page__replay-position")).toBeInViewport();
  return replay;
}

const seekTo = (replay: Page, seconds: number) =>
  replay.getByRole("slider", { name: "過去実況の再生位置" }).fill(String(seconds));

async function wheelThread(page: Page, deltaY: number): Promise<void> {
  const box = await page.locator('.content-area__tab-panel[data-active="true"]').boundingBox();
  if (!box) throw new Error("スレ画面の位置を取得できませんでした");
  await page.mouse.move(box.x + box.width / 3, box.y + box.height / 2);
  await page.mouse.wheel(0, deltaY);
}

test("再生位置への自動スクロールは手でスクロールすると止まり、戻るボタンで再開する", async ({
  tauri,
  localBoard,
}) => {
  const page = tauri.page;
  const replay = await startReplay(tauri, localBoard);
  const line = page.locator(".thread-page__replay-position");
  const back = page.getByRole("button", { name: "再生位置へ戻る" });
  const post = (seconds: number) => page.getByText(`${seconds}秒の感想`, { exact: true });

  // 遠くへ移動すると線は描画範囲の外へ出るが、画面はそこへ付いていく。
  await seekTo(replay, 200);
  await expect(line).toBeInViewport();
  await expect(line).toContainText("12:03:20");
  await expect(back).toHaveCount(0);

  // 再生したまま先のレスへ動かしても、線へ引き戻されない。
  await replay.getByRole("button", { name: "再生", exact: true }).click();
  await wheelThread(page, 4_000);
  await expect(back).toBeVisible();
  await expect(line).not.toBeInViewport();
  await replay.getByRole("button", { name: "5秒進める" }).click();
  await page.waitForTimeout(2_500);
  await expect(line).not.toBeInViewport();

  await back.click();
  await expect(line).toBeInViewport();
  await expect(back).toHaveCount(0);
  await replay.getByRole("button", { name: "停止", exact: true }).click();
  await seekTo(replay, 40);
  await expect(line).toBeInViewport();
  await expect(post(40)).toBeInViewport();

  // ホイールを使わない移動でも止める。
  await page.getByRole("button", { name: "下へジャンプ" }).click();
  await expect(back).toBeVisible();
  await expect(post(290)).toBeInViewport();
});

test("自動スクロールを止めている間は、次のスレへの切り替えも待つ", async ({
  tauri,
  localBoard,
}) => {
  const page = tauri.page;
  const replay = await startReplay(tauri, localBoard);
  const line = page.locator(".thread-page__replay-position");
  const post = (seconds: number) => page.getByText(`${seconds}秒の感想`, { exact: true });

  await seekTo(replay, 280);
  await expect(line).toBeInViewport();
  await wheelThread(page, -1_500);
  await expect(page.getByRole("button", { name: "再生位置へ戻る" })).toBeVisible();
  await seekTo(replay, 340);
  await expect(page.getByRole("button", { name: "再生中のスレへ移動" })).toBeVisible();
  await expect(post(340)).toHaveCount(0);
  await page.getByRole("button", { name: "再生中のスレへ移動" }).click();
  await expect(post(340)).toBeInViewport();
  await expect(line).toBeInViewport();

  // 設定で無効にすると、再生位置を動かしても画面は動かない。
  await replay.getByRole("checkbox", { name: "再生に合わせて自動スクロール" }).uncheck();
  await expect(page.getByRole("button", { name: "再生位置へ戻る" })).toBeVisible();
  await seekTo(replay, 560);
  await page.waitForTimeout(500);
  await expect(post(340)).toBeInViewport();
  await replay.getByRole("button", { name: "再生中のスレをアプリ本体で開く" }).click();
  await expect(post(560)).toBeInViewport();
  await replay.getByRole("checkbox", { name: "再生に合わせて自動スクロール" }).check();
  await expect(page.getByRole("button", { name: "再生位置へ戻る" })).toHaveCount(0);
});

test("ライブ再現でも末尾から離れると止まり、戻るボタンで末尾へ追いつく", async ({
  tauri,
  localBoard,
}) => {
  const page = tauri.page;
  const replay = await startReplay(tauri, localBoard);
  const post = (seconds: number) => page.getByText(`${seconds}秒の感想`, { exact: true });
  const back = page.getByRole("button", { name: "再生位置へ戻る" });
  await seekTo(replay, 200);
  await replay.getByRole("combobox", { name: "アプリ本体のスレ画面の追従" }).selectOption("live");
  await expect(post(200)).toBeInViewport();
  await expect(back).toHaveCount(0);
  await wheelThread(page, -2_000);
  await expect(back).toBeVisible();
  await seekTo(replay, 240);
  await page.waitForTimeout(500);
  await expect(post(240)).not.toBeInViewport();
  await back.click();
  await expect(post(240)).toBeInViewport();
  await expect(back).toHaveCount(0);
  await seekTo(replay, 260);
  await expect(post(260)).toBeInViewport();
});

test("レスのダブルクリックでその時刻へ移り、自動スクロールも再開する", async ({
  tauri,
  localBoard,
}) => {
  const page = tauri.page;
  const replay = await startReplay(tauri, localBoard);
  const line = page.locator(".thread-page__replay-position");
  const post = (seconds: number) => page.getByText(`${seconds}秒の感想`, { exact: true });
  const back = page.getByRole("button", { name: "再生位置へ戻る" });
  const position = replay.getByRole("slider", { name: "過去実況の再生位置" });

  await seekTo(replay, 20);
  await expect(line).toContainText("12:00:20");
  await replay.getByRole("button", { name: "再生", exact: true }).click();
  await wheelThread(page, 2_500);
  await expect(back).toBeVisible();
  // 再生したまま、画面に見えている先のレスを選ぶ。
  const target = await page.getByText(/^\d+秒の感想$/u).evaluateAll((posts) => {
    const middle = window.innerHeight / 2;
    const shown = posts.find((item) => item.getBoundingClientRect().top > middle);
    return Number.parseInt(shown?.textContent ?? "", 10);
  });
  expect(target).toBeGreaterThan(40);
  await post(target).dblclick({ timeout: 5_000 });
  await expect(back).toHaveCount(0);
  await replay.getByRole("button", { name: "停止", exact: true }).click();
  const moved = Number(await position.inputValue());
  expect(moved).toBeGreaterThanOrEqual(target);
  expect(moved).toBeLessThan(target + 10);
  await expect(line).toBeInViewport();
  expect(await page.evaluate(() => window.getSelection()?.toString())).toBe("");

  // 押し間違えても、1回で移動前の位置へ戻せる。
  await replay.getByRole("button", { name: "移動前に戻る" }).click();
  expect(Number(await position.inputValue())).toBeLessThan(target - 10);
  await expect(line).toBeInViewport();

  // IDは出現数の表示に使うため、続けて押しても再生位置を動かさない。
  const before = await position.inputValue();
  await page.locator(".thread-page__responses .res__id").first().dblclick();
  await page.waitForTimeout(300);
  expect(await position.inputValue()).toBe(before);
});
