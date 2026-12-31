import type { Page } from "@playwright/test";

import { expect, type TauriApp, test } from "./fixtures.mjs";

const THREAD_TITLE = "ローカルテストスレッド";

/** 掲示板の日付表記で、指定した秒数だけ前に投稿されたレスの1行を作る。 */
function createPost(message: string, secondsAgo: number, title = ""): string {
  const date = new Date(Date.now() - secondsAgo * 1_000);
  const pad = (value: number) => String(value).padStart(2, "0");
  const day = `${date.getFullYear()}/${pad(date.getMonth() + 1)}/${pad(date.getDate())}(木)`;
  const time = `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
  return `名無し<>sage<>${day} ${time} ID:local<>${message}<>${title}`;
}

async function openUrl(page: Page, url: string): Promise<void> {
  await page.getByTestId("title-bar-title").click();
  const input = page.getByPlaceholder("URLを入力");
  await input.fill(url);
  await input.press("Enter");
}

/** コメントを画面に流し始め、流れたコメントの本文を読む関数を返す。 */
async function startOverlay(page: Page, tauri: TauriApp): Promise<() => Promise<string>> {
  await page
    .locator(".status-bar")
    .getByRole("button", { name: /コメントOverlay制御/u })
    .click();
  await page.getByRole("button", { name: "コメントを画面に流す: OFF" }).click();
  await expect(page.getByRole("button", { name: "コメントを画面に流す: ON" })).toBeVisible();
  await page.locator(".mini-window__close").click();

  // 流れ終えたコメントは画面から消えるため、一度でも現れた本文を覚えておく。
  const overlay = await tauri.window("overlay");
  await overlay.evaluate(() => {
    const seen = new Set<string>();
    new MutationObserver(() => {
      for (const comment of document.querySelectorAll(".comment-overlay-stage__comment")) {
        seen.add(comment.textContent ?? "");
      }
    }).observe(document.body, { childList: true, subtree: true });
    Object.assign(window, { readSeenComments: () => [...seen].join("\n") });
  });
  return () =>
    overlay.evaluate(() =>
      (window as typeof window & { readSeenComments: () => string }).readSeenComments(),
    );
}

test("別のタブへ移ると実況を一時停止し、戻ると最新から再開し、別のページを開くと終了する", async ({
  page,
  localBoard,
  tauri,
}) => {
  await page.evaluate(() => localStorage.setItem("config_auto_load_second", "3000"));
  await page.reload();
  const posts = [createPost("開始前のレス", 3_600, THREAD_TITLE)];
  localBoard.setDat(posts.join("\n"));
  await openUrl(page, localBoard.threadUrl);
  const responses = page.locator(
    '.content-area__tab-panel[data-active="true"] .thread-page__responses',
  );
  await expect(responses.locator('[data-res-num="1"]')).toContainText("開始前のレス");

  const overlayControl = page
    .locator(".status-bar")
    .getByRole("button", { name: /コメントOverlay制御/u });
  const readSeen = await startOverlay(page, tauri);
  const threadTab = page.getByRole("tab", { name: new RegExp(THREAD_TITLE, "u") });
  const playingMark = threadTab.getByRole("img", { name: "コメントを画面に流しています" });
  const pausedMark = threadTab.getByRole("img", { name: /^実況を一時停止しています/u });
  await expect(playingMark).toBeVisible();

  await openUrl(page, localBoard.boardUrl);
  await expect(page.getByRole("tab", { name: /ローカルテスト板/u })).toBeVisible();
  await expect(pausedMark).toBeVisible();
  await expect(overlayControl).toHaveAccessibleName(/一時停止中/u);

  posts.push(createPost("離れていた間のレス", 600));
  localBoard.setDat(posts.join("\n"));
  await threadTab.click();
  await expect(playingMark).toBeVisible();
  posts.push(createPost("戻ってからのレス", 0));
  localBoard.setDat(posts.join("\n"));
  await page.getByRole("button", { name: "更新", exact: true }).click();
  await expect(responses.locator('[data-res-num="3"]')).toContainText("戻ってからのレス");
  await expect.poll(readSeen, { timeout: 15_000 }).toContain("戻ってからのレス");
  expect(await readSeen()).not.toContain("離れていた間のレス");

  await page.getByRole("button", { name: "戻る", exact: true }).click();
  await expect(threadTab).toHaveCount(0);
  // スレ以外のページでは、実況を終えると操作ボタンも消える。
  await expect(overlayControl).toHaveCount(0);
});

test("満了すると、副題が同じ過疎スレではなく人が集まるスレへ移り、実況も続ける", async ({
  page,
  localBoard,
  tauri,
}) => {
  await page.evaluate(() => {
    localStorage.setItem("config_auto_load_second", "3000");
    localStorage.setItem("config_auto_next_thread", "on");
    localStorage.setItem("config_auto_next_thread_mode", "aggressive");
  });
  await page.reload();
  const RESPONSE_LIMIT = 60;
  const nowSeconds = Math.floor(Date.now() / 1_000);
  const createThread = (secondsAgo: number, title: string, count: number) => ({
    id: String(nowSeconds - secondsAgo),
    title,
    posts: Array.from({ length: count }, (_, index) =>
      createPost(`${title}のレス${index + 1}`, secondsAgo, index === 0 ? title : ""),
    ),
  });
  const current = createThread(600, "番組実況 ★1【司会】", RESPONSE_LIMIT - 1);
  const quiet = createThread(120, "番組実況 ★2【司会】", 2);
  const crowded = createThread(120 + 1, "番組実況 ★2【歌手】", 40);
  localBoard.setResponseLimit(RESPONSE_LIMIT);
  localBoard.setThreads([current]);
  await openUrl(page, `${localBoard.origin}/test/read.cgi/local/${current.id}/`);
  const responses = page.locator(
    '.content-area__tab-panel[data-active="true"] .thread-page__responses',
  );
  await expect(responses.locator("[data-res-num]").first()).toContainText("番組実況 ★1");
  const readSeen = await startOverlay(page, tauri);
  const status = page.getByRole("button", { name: /^スレッド自動更新: /u });
  await status.click();
  await page
    .locator(".mini-window__toggle-row")
    .filter({ has: page.getByText("自動更新", { exact: true }) })
    .getByRole("button")
    .click();
  await page.locator(".mini-window__close").click();
  await expect(status).not.toHaveAccessibleName("スレッド自動更新: OFF");

  current.posts.push(createPost("満了させるレス", 0));
  localBoard.setThreads([current, quiet, crowded]);
  const nextTab = page.getByRole("tab", { name: /番組実況 ★2【歌手】/u });
  await expect(nextTab).toBeVisible({ timeout: 30_000 });
  await expect(nextTab.getByRole("img", { name: "コメントを画面に流しています" })).toBeVisible();
  await expect(responses.locator("[data-res-num]").first()).toContainText("番組実況 ★2【歌手】");

  crowded.posts.push(createPost("次スレの新着", 0));
  localBoard.setThreads([current, quiet, crowded]);
  await expect.poll(readSeen, { timeout: 20_000 }).toContain("次スレの新着");

  // テスト用Overlayを明示的に停止してからアプリを終了する。
  await page
    .locator(".status-bar")
    .getByRole("button", { name: /コメントOverlay制御/u })
    .click();
  await page.getByRole("button", { name: "コメントを画面に流す: ON" }).click();
  await expect(page.getByRole("button", { name: "コメントを画面に流す: OFF" })).toBeVisible();
});
