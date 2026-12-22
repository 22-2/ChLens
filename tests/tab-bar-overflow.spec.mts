import { expect, test } from "./fixtures.mjs";

test("2ペインの垂直タブバーは横にはみ出さず縦にスクロールできる", async ({ page, extensionId }) => {
  await page.addInitScript(() => {
    localStorage.setItem("config_tab_bar_orientation", "vertical");
    localStorage.setItem("config_tab_bar_collapsed", "off");
  });
  await page.goto(`chrome-extension://${extensionId}/view/index.html`);
  const command = async (name: string) => {
    await page.getByTitle("メニュー", { exact: true }).click();
    await page.getByRole("button", { name: "コマンドパレット", exact: true }).click();
    // メニューから開いたパレットはコマンド入力モードなので、接頭辞を付けずに検索する。
    await page.getByPlaceholder("コマンドを検索...").fill(name);
    await page.getByRole("option", { name: new RegExp(name, "u") }).click();
  };
  await command("2ペインで表示");
  const bar = page.locator(".tab-bar--vertical.tab-bar--multiple-panes");
  await expect(bar).toBeVisible();
  // フォーカス先を切り替えても、左右の選択中タブは同じ行に並び、操作先でないほうだけ控えめにする。
  const activeTabs = bar.locator(".tab--active");
  await expect(activeTabs).toHaveCount(2);
  for (const index of [0, 1]) {
    await activeTabs.nth(index).click();
    await expect(activeTabs.nth(index)).not.toHaveClass(/tab--pane-unfocused/u);
    await expect(activeTabs.nth(1 - index)).toHaveClass(/tab--pane-unfocused/u);
    const states = await activeTabs.evaluateAll((tabs) =>
      tabs.map((tab) => ({
        top: tab.getBoundingClientRect().top,
        background: getComputedStyle(tab).backgroundColor,
      })),
    );
    expect(states[0]!.top).toBe(states[1]!.top);
    for (const state of states) expect(state.background).not.toBe("rgba(0, 0, 0, 0)");
  }
  const handle = bar.getByRole("separator", { name: "タブバーの幅を変更" });
  const initialWidth = (await bar.boundingBox())!.width;
  const handleBox = (await handle.boundingBox())!;
  await page.mouse.move(handleBox.x + handleBox.width / 2, handleBox.y + 12);
  await page.mouse.down();
  await page.mouse.move(handleBox.x + handleBox.width / 2 + 30, handleBox.y + 12, { steps: 4 });
  await page.mouse.up();
  expect((await bar.boundingBox())!.width).toBeGreaterThan(initialWidth);
  for (let i = 0; i < 20; i++) {
    await page.getByRole("button", { name: "新しいタブ", exact: true }).first().click();
  }
  // 設定ボタンを固定するため、スクロール領域はバー本体ではなく内側の本文になった。
  const body = bar.locator(".tab-bar__body");
  const size = await body.evaluate((element) => ({
    scrollWidth: element.scrollWidth,
    clientWidth: element.clientWidth,
    overflowX: getComputedStyle(element).overflowX,
    scrollHeight: element.scrollHeight,
    clientHeight: element.clientHeight,
  }));
  expect(size.scrollWidth).toBeLessThanOrEqual(size.clientWidth);
  expect(size.overflowX).toBe("hidden");
  expect(size.scrollHeight).toBeGreaterThan(size.clientHeight);
  await body.evaluate((element) => {
    element.scrollTop = element.scrollHeight;
  });
  expect(await body.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
  await bar.getByRole("button", { name: "簡易表示にする" }).click();
  const collapsed = await bar.evaluate((element) => ({
    width: element.clientWidth,
    scrollWidth: element.scrollWidth,
  }));
  expect(collapsed.scrollWidth).toBeLessThanOrEqual(collapsed.width);
});
