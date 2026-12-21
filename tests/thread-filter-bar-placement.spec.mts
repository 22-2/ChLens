import type { Page } from "@playwright/test";

import { expect, test } from "./fixtures.mjs";

async function openLongThread(page: Page, extensionId: string, threadUrl: string): Promise<void> {
  await page.goto(`chrome-extension://${extensionId}/view/index.html`);
  await page.getByTestId("title-bar-title").click();
  await page.getByPlaceholder("URLを入力").fill(threadUrl);
  await page.getByPlaceholder("URLを入力").press("Enter");
  await expect(page.locator('[data-res-num="1"]')).toBeVisible();
}

function measureBar(page: Page) {
  return page.evaluate(() => {
    const bar = document.querySelector<HTMLElement>(".thread-page__filter-bar");
    const pane = document.querySelector<HTMLElement>(
      '.content-area__tab-panel[data-active="true"]',
    );
    return {
      barTop: bar ? Math.round(bar.getBoundingClientRect().top) : null,
      paneTop: pane ? Math.round(pane.getBoundingClientRect().top) : null,
      viewport: bar ? bar.classList.contains("thread-page__filter-bar--viewport") : null,
    };
  });
}

test("スレ上端のフィルタバーはスクロールしても本文の上端に留まり、画面上端へ移すとウィンドウの最上部に留まる", async ({
  page,
  extensionId,
  localBoard,
}) => {
  const thread = localBoard.addLargeThread(120);
  await openLongThread(page, extensionId, thread.threadUrl);

  const filter = page.getByRole("button", { name: "フィルターを開閉", exact: true });
  const scroller = page.locator('.content-area__tab-panel[data-active="true"]');
  // 利用者と同じくマウスホイールで読み進める。
  const scrollBy = async (deltaY: number) => {
    await scroller.hover({ position: { x: 200, y: 200 } });
    await page.mouse.wheel(0, deltaY);
  };

  await filter.click();
  await expect(page.locator(".thread-page__filter-bar")).toBeVisible();
  await scrollBy(900);
  await expect
    .poll(async () => {
      const state = await measureBar(page);
      return state.barTop !== null && state.paneTop !== null ? state.barTop - state.paneTop : null;
    })
    .toBe(0);

  await filter.click();
  await expect.poll(async () => (await measureBar(page)).viewport).toBe(true);
  await expect.poll(async () => (await measureBar(page)).barTop).toBe(0);
  await scrollBy(900);
  await expect.poll(async () => (await measureBar(page)).barTop).toBe(0);
  await scrollBy(-300);
  await expect.poll(async () => (await measureBar(page)).barTop).toBe(0);
});

test("上端のホイールで開いたフィルタバーを画面上端へ移しても、下へスクロールしても閉じずに留まる", async ({
  page,
  extensionId,
  localBoard,
}) => {
  const thread = localBoard.addLargeThread(120);
  await openLongThread(page, extensionId, thread.threadUrl);

  const filter = page.getByRole("button", { name: "フィルターを開閉", exact: true });
  const scroller = page.locator('.content-area__tab-panel[data-active="true"]');
  const bar = page.locator(".thread-page__filter-bar");

  // 先頭で上へホイールすると、フィルタバーが開く。
  await scroller.hover({ position: { x: 200, y: 200 } });
  await page.mouse.wheel(0, -120);
  await expect(bar).toBeVisible();

  await filter.click();
  await expect.poll(async () => (await measureBar(page)).viewport).toBe(true);

  await scroller.hover({ position: { x: 200, y: 200 } });
  await page.mouse.wheel(0, 900);
  await expect(bar).toBeVisible();
  await expect.poll(async () => (await measureBar(page)).barTop).toBe(0);
});
