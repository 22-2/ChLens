import { expect, test } from "./fixtures.mjs";
import { openThreadFromBoard, waitForThreadLoaded } from "./thread-scroll-helpers.mjs";

test("縦ツールバーはミニマップに沿って移動し、再読み込み後も位置を保つ", async ({
  page,
  extensionId,
  localBoard,
}) => {
  const thread = localBoard.addLargeThread(200);
  await openThreadFromBoard(page, extensionId, localBoard.boardUrl, thread.title);
  await waitForThreadLoaded(page, thread.threadUrl, 200);
  const panel = page.locator('.content-area__tab-panel[data-active="true"]');
  const toolbar = panel.getByRole("toolbar", { name: "スレッド操作" });
  const minimap = panel.locator(".thread-page__minimap-canvas");
  const handle = toolbar.getByRole("button", { name: "ツールバーを移動" });
  const before = (await toolbar.boundingBox())!;
  const grip = (await handle.boundingBox())!;
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await page.mouse.down();
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2 - 120, { steps: 8 });
  await page.mouse.up();
  const moved = (await toolbar.boundingBox())!;
  const map = (await minimap.boundingBox())!;
  expect(moved.y).toBeLessThan(before.y - 50);
  expect(moved.x + moved.width).toBeLessThanOrEqual(map.x);
  expect(map.x - (moved.x + moved.width)).toBeLessThanOrEqual(3);
  await toolbar.getByRole("button", { name: "下へジャンプ" }).click();
  await expect.poll(async () => (await toolbar.boundingBox())!.y).toBeCloseTo(moved.y, 0);
  await toolbar.getByRole("button", { name: "自動読み込みを開始" }).click();
  await expect(toolbar.getByRole("button", { name: "自動更新を一時停止" })).toBeVisible();
  await toolbar.getByRole("button", { name: "自動更新を一時停止" }).click();
  await expect(toolbar.getByRole("button", { name: "自動更新を再開" })).toBeVisible();
  await expect(page.locator(".status-bar").getByText("一時停止中")).toBeVisible();
  await page.reload();
  await waitForThreadLoaded(page, thread.threadUrl, 200);
  await expect.poll(async () => (await toolbar.boundingBox())?.y ?? 0).toBeCloseTo(moved.y, 0);
});

test("縦ツールバーはステータスバーのミニウィンドウより背面に置く", async ({
  page,
  extensionId,
  localBoard,
}) => {
  // ミニウィンドウは下端の項目から上へ開くため、ツールバーを最下端へ置いて確実に重ねる。
  await page.addInitScript(() => localStorage.setItem("config_thread_toolbar_position", "1"));
  const thread = localBoard.addLargeThread(200);
  await openThreadFromBoard(page, extensionId, localBoard.boardUrl, thread.title);
  await waitForThreadLoaded(page, thread.threadUrl, 200);
  const toolbar = page.getByRole("toolbar", { name: "スレッド操作" });
  await expect(toolbar).toBeVisible();
  await page.getByRole("button", { name: /^スレッド自動更新: / }).click();
  const miniWindow = page.locator(".mini-window");
  await expect(miniWindow).toBeVisible();

  const toolbarBox = (await toolbar.boundingBox())!;
  const miniWindowBox = (await miniWindow.boundingBox())!;
  const left = Math.max(toolbarBox.x, miniWindowBox.x);
  const right = Math.min(toolbarBox.x + toolbarBox.width, miniWindowBox.x + miniWindowBox.width);
  const top = Math.max(toolbarBox.y, miniWindowBox.y);
  const bottom = Math.min(toolbarBox.y + toolbarBox.height, miniWindowBox.y + miniWindowBox.height);
  // 重なりがなければ前後関係を確かめられないため、配置が変わったときはここで気づけるようにする。
  expect(right - left).toBeGreaterThan(0);
  expect(bottom - top).toBeGreaterThan(0);

  const topmostIsMiniWindow = await page.evaluate(
    ([x, y]) => document.elementFromPoint(x, y)?.closest(".mini-window") != null,
    [(left + right) / 2, (top + bottom) / 2],
  );
  expect(topmostIsMiniWindow).toBe(true);
});

test("フローティングボタンはサイドパネルの開閉とリサイズに追従する", async ({
  page,
  extensionId,
  localBoard,
}) => {
  const thread = localBoard.addLargeThread(200);
  await openThreadFromBoard(page, extensionId, localBoard.boardUrl, thread.title);
  await waitForThreadLoaded(page, thread.threadUrl, 200);
  const down = page.getByRole("button", { name: "下へジャンプ" });
  await expect(down).toBeVisible();
  const before = (await down.boundingBox())!;
  await page.getByRole("button", { name: "サイドパネルを開く" }).click();
  const sidePanel = page.getByRole("complementary", { name: "サイドパネル" });
  const threadPanel = page.locator('.content-area__tab-panel[data-active="true"]');
  const assertOutside = async () => {
    const side = (await sidePanel.boundingBox())!;
    const button = (await down.boundingBox())!;
    expect(button.x + button.width).toBeLessThanOrEqual(side.x);
    const thread = (await threadPanel.boundingBox())!;
    expect(thread.x + thread.width).toBeLessThanOrEqual(side.x);
  };
  await expect.poll(async () => (await down.boundingBox())!.x).toBeLessThan(before.x);
  await assertOutside();
  const handle = sidePanel.getByRole("separator", { name: "サイドパネルの幅" });
  const handleBox = (await handle.boundingBox())!;
  await page.mouse.move(handleBox.x + handleBox.width / 2, handleBox.y + 80);
  await page.mouse.down();
  await page.mouse.move(handleBox.x - 100, handleBox.y + 80, { steps: 10 });
  await expect.poll(async () => (await sidePanel.boundingBox())!.width).toBeGreaterThan(400);
  await expect
    .poll(async () => {
      const side = (await sidePanel.boundingBox())!;
      const button = (await down.boundingBox())!;
      return button.x + button.width - side.x;
    })
    .toBeLessThanOrEqual(0);
  await page.mouse.up();
  await assertOutside();
  await down.click();
  const auto = page.getByRole("button", { name: "自動読み込みを開始" });
  await expect(auto).toBeAttached();
  const positions = await auto.evaluate((button) => {
    const b = button.getBoundingClientRect();
    const panel = document.querySelector(".side-panel")!.getBoundingClientRect();
    return { right: b.right, left: panel.left };
  });
  expect(positions.right).toBeLessThanOrEqual(positions.left);
  await page.getByRole("button", { name: "サイドパネルを閉じる" }).click();
  await page
    .locator('.content-area__tab-panel[data-active="true"]')
    .evaluate((el) => el.scrollTo(0, 0));
  await expect.poll(async () => (await down.boundingBox())?.x).toBeCloseTo(before.x, 0);
});

test("狭いペインでもステータスバーから書き込みパネルを開き、閉じるボタンで閉じられる", async ({
  page,
  extensionId,
  localBoard,
}) => {
  await page.setViewportSize({ width: 750, height: 700 });
  const thread = localBoard.addLargeThread(200);
  await openThreadFromBoard(page, extensionId, localBoard.boardUrl, thread.title);
  await waitForThreadLoaded(page, thread.threadUrl, 200);
  await page.getByRole("button", { name: "サイドパネルを開く" }).click();
  const bar = page.locator(".pane-column .status-bar");
  const dimensions = await bar.evaluate((element) => ({
    width: element.clientWidth,
    scrollWidth: element.scrollWidth,
  }));
  expect(dimensions.scrollWidth).toBeLessThanOrEqual(dimensions.width);
  await page.getByRole("button", { name: "書き込みパネルを開閉" }).click();
  const writePanel = page.locator(".bottom-panel");
  await expect(writePanel.getByRole("textbox", { name: "本文" })).toBeVisible();
  // サイドパネルが重なる幅でも、右端の閉じるボタンが隠れずに押せることを確かめる。
  await writePanel.getByRole("button", { name: "書き込みパネルを閉じる" }).click();
  await expect(writePanel).toBeHidden();
});

test("サイドパネルの開閉で読んでいるレスを保つ", async ({ page, extensionId, localBoard }) => {
  await page.setViewportSize({ width: 750, height: 700 });
  const thread = localBoard.addLargeThread(1000);
  await openThreadFromBoard(page, extensionId, localBoard.boardUrl, thread.title);
  await waitForThreadLoaded(page, thread.threadUrl, 1000);
  const panel = page.locator('.content-area__tab-panel[data-active="true"]');
  await panel.evaluate((element) => element.scrollTo(0, element.scrollHeight * 0.7));
  await expect
    .poll(async () => panel.evaluate((element) => element.scrollTop))
    .toBeGreaterThan(1000);
  // 位置を保つ基準は、画面の上端にかかるレス。その下のレスは、幅が狭まって上のレスの折り返しが
  // 増えると押し下げられるため、途中の高さに見えるレスで比べると書体や文字サイズ次第で変わる。
  const readTopRes = () =>
    panel.evaluate(async (element) => {
      // 幅が変わった後の位置の補正は次のフレームで行われるため、描画が進んでから読む。
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      );
      const top = element.getBoundingClientRect().top;
      const res = [...element.querySelectorAll<HTMLElement>("[data-res-num]")].find(
        (item) => item.getBoundingClientRect().bottom > top,
      );
      return {
        num: res?.dataset.resNum,
        offset: res ? res.getBoundingClientRect().top - top : Number.NaN,
      };
    });
  const expectTopRes = async (expected: Awaited<ReturnType<typeof readTopRes>>) => {
    const current = await readTopRes();
    expect(current.num).toBe(expected.num);
    expect(Math.abs(current.offset - expected.offset)).toBeLessThanOrEqual(1);
  };
  // 仮想スクロールはスクロール後の実測でも位置を補正するため、動かなくなるまで待つ。
  let before = await readTopRes();
  await expect(async () => {
    const previous = before;
    before = await readTopRes();
    expect(before.num).toBeDefined();
    expect(before).toEqual(previous);
  }).toPass({ timeout: 5000 });
  const panelWidth = () => panel.evaluate((element) => element.clientWidth);
  const widthBefore = await panelWidth();
  await page.getByRole("button", { name: "サイドパネルを開く" }).click();
  // 幅が変わる前の位置を読むと必ず一致してしまうため、狭まったことを先に確かめる。
  await expect.poll(panelWidth).toBeLessThan(widthBefore);
  await expect(() => expectTopRes(before)).toPass({ timeout: 5000 });
  await page.getByRole("button", { name: "サイドパネルを閉じる" }).click();
  await expect.poll(panelWidth).toBe(widthBefore);
  await expect(() => expectTopRes(before)).toPass({ timeout: 5000 });
});

test("2ペインではサイドパネルの幅に合わせて両ペインが縮む", async ({
  page,
  extensionId,
  localBoard,
}) => {
  const first = localBoard.addLargeThread(200, { id: "1000000003", title: "左のスレ" });
  const second = localBoard.addLargeThread(200, { id: "1000000004", title: "右のスレ" });
  await openThreadFromBoard(page, extensionId, localBoard.boardUrl, first.title);
  await waitForThreadLoaded(page, first.threadUrl, 200);
  await page.getByTitle("メニュー", { exact: true }).click();
  await page.getByRole("button", { name: "コマンドパレット", exact: true }).click();
  await page.getByPlaceholder("コマンドを検索...").fill("2ペインで表示");
  await page.getByRole("option", { name: /2ペインで表示/u }).click();
  await page.getByTestId("title-bar-title").click();
  await page.getByPlaceholder("URLを入力").fill(second.threadUrl);
  await page.getByPlaceholder("URLを入力").press("Enter");
  await waitForThreadLoaded(page, second.threadUrl, 200);
  const panes = page.locator(".pane-column");
  const left = panes.nth(0).getByRole("button", { name: "下へジャンプ" });
  const right = panes.nth(1).getByRole("button", { name: "下へジャンプ" });
  await expect(left).toBeVisible();
  await expect(right).toBeVisible();
  const leftBefore = (await left.boundingBox())!.x;
  const rightBefore = (await right.boundingBox())!.x;
  await page.getByRole("button", { name: "サイドパネルを開く" }).click();
  const side = page.getByRole("complementary", { name: "サイドパネル" });
  await expect.poll(async () => (await right.boundingBox())!.x).toBeLessThan(rightBefore);
  await expect.poll(async () => (await left.boundingBox())!.x).toBeLessThan(leftBefore);
  const rightPane = (await panes.nth(1).boundingBox())!;
  expect(rightPane.x + rightPane.width).toBeLessThanOrEqual((await side.boundingBox())!.x);
  expect((await right.boundingBox())!.x + (await right.boundingBox())!.width).toBeLessThanOrEqual(
    (await side.boundingBox())!.x,
  );
});
