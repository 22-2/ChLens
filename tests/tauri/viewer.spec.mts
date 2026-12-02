import { expect, test } from "./fixtures.mjs";

// 閲覧専用ビルド（VIEWER=true）の実行ファイルでだけ検証する。通常のTauri版のE2Eには含めない。
// 実行は pnpm run test:e2e:viewer。同梱DBは tests/fixtures/siki-viewer のログから作られる。
test.skip(
  process.env.CHLENS_E2E_VIEWER !== "true",
  "閲覧専用ビルドのE2Eは test:e2e:viewer で実行する",
);

test("同梱ログの板が板一覧に並び、板を開くとログが一覧になりスレを読める", async ({
  page,
  localBoard,
}) => {
  await page.getByRole("button", { name: "板一覧を開く", exact: true }).click();

  // 板一覧は同梱ログのある板だけで、Sikiのホスト名ごとに分かれる。
  const menu = page.getByRole("button", { name: "保存ログ", exact: true });
  await expect(menu).toBeVisible();
  if ((await menu.getAttribute("aria-expanded")) === "false") await menu.click();
  const category = page.getByRole("button", { name: "example.com", exact: true });
  await expect(category).toBeVisible();
  if ((await category.getAttribute("aria-expanded")) === "false") await category.click();
  await expect(page.getByRole("button", { name: "example.net", exact: true })).toBeVisible();
  await page.getByText("テスト板アルファ", { exact: true }).click();

  // 板を開くと、その板のログだけが一覧になる。
  const panel = page.locator('.content-area__tab-panel[data-active="true"]');
  await expect(panel.getByText("アルファ板の最初のスレ", { exact: true })).toBeVisible();
  await expect(panel.getByText("アルファ板の二つ目のスレ", { exact: true })).toBeVisible();
  await expect(panel.getByText("ベータ板のスレ", { exact: true })).toHaveCount(0);

  await panel.getByText("アルファ板の最初のスレ", { exact: true }).click();
  const responses = page.locator(
    '.content-area__tab-panel[data-active="true"] .thread-page__responses',
  );
  await expect(responses.locator('[data-res-num="1"]')).toContainText("アルファ一番目の本文");
  await expect(responses.locator('[data-res-num="3"]')).toContainText("アルファ三番目の本文");

  // 書き込みは閲覧専用ビルドでは使えない。
  await expect(page.getByRole("button", { name: /書き込み/u })).toHaveCount(0);

  // 板一覧もスレ一覧も同梱ログから読むので、掲示板（ここではローカルの試験用サーバー）へ通信しない。
  expect(localBoard.requests).toEqual([]);
});

test("別の板のログも閲覧履歴の保存ログ検索で横断して探せる", async ({ page }) => {
  await page.getByTitle("メニュー", { exact: true }).click();
  await page.getByRole("button", { name: "閲覧履歴", exact: true }).click();
  const panel = page.locator('.content-area__tab-panel[data-active="true"]');

  // 絞り込み欄は閉じた状態で始まるため、フィルターの開閉ボタンから開く。
  await page.getByRole("button", { name: "フィルターを開閉" }).click();
  // 本文は `content:` を付けると検索できる。タイトルや板名はそのまま検索できる。
  const search = panel.getByPlaceholder("タイトル・板を検索（本文は content:）");
  await search.fill("content:ベータ板だけにある固有の語句");
  await expect(
    panel.locator(".simple-data-table__title").filter({ hasText: "ベータ板のスレ" }),
  ).toBeVisible();
  // 語を含まないログは、本文を読まずに一致なしになる。
  await expect(
    panel.locator(".simple-data-table__title").filter({ hasText: "アルファ板の最初のスレ" }),
  ).toHaveCount(0);

  // 全角・半角や大文字小文字を区別せず、本文検索でも同じ正規化で探せる。
  await search.fill("content:ｱﾙﾌｧ一番目");
  await expect(
    panel.locator(".simple-data-table__title").filter({ hasText: "アルファ板の最初のスレ" }),
  ).toBeVisible();
  await expect(
    panel.locator(".simple-data-table__title").filter({ hasText: "ベータ板のスレ" }),
  ).toHaveCount(0);
});
