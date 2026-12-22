import { expect, type Page } from "@playwright/test";

import type { startLocalBoard } from "./localboard.mjs";

type LocalBoard = Awaited<ReturnType<typeof startLocalBoard>>;

async function openUrl(page: Page, url: string) {
  await page.getByTestId("title-bar-title").click();
  const urlInput = page.getByPlaceholder("URLを入力");
  await urlInput.fill(url);
  await urlInput.press("Enter");
}

/**
 * 写真に近い画像をブラウザで作る。単色に近い画像は登録時に確認が出るため、模様を入れる。
 * 元の画像、それを縮小・再圧縮した画像、無関係な画像の3つをJPEGで返す。
 */
async function createTestImages(
  page: Page,
): Promise<Record<"original" | "recompressed" | "other", number[]>> {
  return page.evaluate(async () => {
    const toBytes = async (canvas: OffscreenCanvas, quality: number) =>
      Array.from(
        new Uint8Array(
          await (await canvas.convertToBlob({ type: "image/jpeg", quality })).arrayBuffer(),
        ),
      );

    const original = new OffscreenCanvas(640, 480);
    const context = original.getContext("2d")!;
    const gradient = context.createLinearGradient(0, 0, 640, 480);
    gradient.addColorStop(0, "#2a6");
    gradient.addColorStop(1, "#c42");
    context.fillStyle = gradient;
    context.fillRect(0, 0, 640, 480);
    for (let i = 0; i < 60; i++) {
      context.fillStyle = `hsl(${(i * 37) % 360} 60% ${30 + (i % 50)}%)`;
      context.beginPath();
      context.arc((i * 211) % 640, (i * 97) % 480, 10 + (i % 40), 0, Math.PI * 2);
      context.fill();
    }

    const recompressed = new OffscreenCanvas(320, 240);
    recompressed.getContext("2d")!.drawImage(original, 0, 0, 320, 240);

    const other = new OffscreenCanvas(640, 480);
    const otherContext = other.getContext("2d")!;
    for (let x = 0; x < 640; x += 40) {
      otherContext.fillStyle = `hsl(${(x * 3) % 360} 70% ${x % 80 === 0 ? 25 : 75}%)`;
      otherContext.fillRect(x, 0, 40, 480);
    }
    otherContext.fillStyle = "#111";
    otherContext.fillRect(400, 60, 180, 120);

    return {
      original: await toBytes(original, 0.9),
      recompressed: await toBytes(recompressed, 0.5),
      other: await toBytes(other, 0.9),
    };
  });
}

/**
 * 両版で、画像の右クリック（サムネイルとビューア）から類似画像NGに登録すると、
 * 似た画像のサムネイルだけがぼかされることを確かめる。
 * 自動での画像取得（config_manual_image_loading=off）にしてから呼ぶ。
 */
export async function verifySimilarImageNgRegistration(
  page: Page,
  localBoard: LocalBoard,
): Promise<void> {
  const images = await createTestImages(page);
  localBoard.setImageBody(1, new Uint8Array(images.original), "image/jpeg");
  localBoard.setImageBody(2, new Uint8Array(images.recompressed), "image/jpeg");
  localBoard.setImageBody(3, new Uint8Array(images.other), "image/jpeg");
  localBoard.setDat(
    [
      `名無し<>sage<>2026/10/02(金) 12:00:00 ID:local001<>元の画像 ${localBoard.origin}/img/1.png<>ローカルテストスレッド`,
      `名無し<>sage<>2026/10/02(金) 12:01:00 ID:local002<>再圧縮 ${localBoard.origin}/img/2.png<>`,
      `名無し<>sage<>2026/10/02(金) 12:02:00 ID:local003<>別の画像 ${localBoard.origin}/img/3.png<>`,
      `名無し<>sage<>2026/10/02(金) 12:03:00 ID:local004<>2枚 ${localBoard.origin}/img/2.png ${localBoard.origin}/img/3.png<>`,
    ].join("\n"),
  );

  await openUrl(page, localBoard.threadUrl);
  const panel = page.locator('.content-area__tab-panel[data-active="true"]');
  const thumb = (resNum: number) => panel.locator(`[data-res-num="${resNum}"] .res__thumb--image`);
  for (const resNum of [1, 2, 3]) {
    await expect
      .poll(() =>
        thumb(resNum)
          .locator("img")
          .evaluate((image) => (image as HTMLImageElement).naturalWidth),
      )
      .toBeGreaterThan(0);
    // ルールがないうちは、判定待ちのぼかしも掛けない。
    await expect(thumb(resNum)).not.toHaveClass(/res__thumb--blurred/);
  }

  await thumb(1).click({ button: "right" });
  await page.getByRole("menuitem", { name: "類似画像NGに登録", exact: true }).click();

  await expect(thumb(1)).toHaveClass(/res__thumb--blurred/);
  await expect(thumb(2)).toHaveClass(/res__thumb--blurred/);
  // ぼかしの理由は、画像にかざしたときの表示（title）に出る。登録時の名前「類似画像」が入る。
  await expect(thumb(1)).toHaveAttribute("title", /^NGルール: 類似画像\n/u);
  // 判定が終わってからのぼかし（判定待ちではない）であることを確かめる。
  await expect(thumb(1)).not.toHaveClass(/res__thumb--hash-pending/);
  await expect(thumb(2)).not.toHaveClass(/res__thumb--hash-pending/);
  await expect(thumb(3)).not.toHaveClass(/res__thumb--blurred/);
  // 複数の画像を貼ったレスでも、似た画像だけをぼかし、ほかの画像は巻き込まない。
  await expect(thumb(4)).toHaveCount(2);
  await expect(thumb(4).nth(0)).toHaveClass(/res__thumb--blurred/);
  await expect(thumb(4).nth(1)).not.toHaveClass(/res__thumb--blurred/);

  // 同じ画像をもう一度登録しようとしても、ルールは増えない。
  await thumb(1).click({ button: "right" });
  await page.getByRole("menuitem", { name: "類似画像NGに登録", exact: true }).click();
  // 読み上げ用の通知にも同じ文言が入るため、表示中の通知タイトルを選ぶ。
  await expect(page.getByText("この画像は類似画像NGに登録済みです", { exact: true })).toBeVisible();

  // ビューアの右クリックからも登録できる。
  // 画像が1枚のレスではクリックがインライン展開になるため、メニューからビューアを開く。
  await thumb(3).click({ button: "right" });
  await page.getByRole("menuitem", { name: "ビューアで開く", exact: true }).click();
  const viewerImage = page.locator(".media-viewer .media-viewer__image");
  await expect
    .poll(() => viewerImage.evaluate((image) => (image as HTMLImageElement).naturalWidth))
    .toBeGreaterThan(0);
  await viewerImage.click({ button: "right" });
  await page.getByRole("menuitem", { name: "類似画像NGに登録", exact: true }).click();
  await page.keyboard.press("Escape");
  await expect(thumb(3)).toHaveClass(/res__thumb--blurred/);
  await expect(thumb(3)).not.toHaveClass(/res__thumb--hash-pending/);

  // 設定のNGエディタで、登録したハッシュにカーソルを合わせると、登録時の縮小画像と元のURLが出る。
  await page.getByTitle("メニュー", { exact: true }).click();
  await page.locator('.nav-bar__menu-action[title="設定を開く"]').click();
  const settings = page.locator('.content-area__tab-panel[data-active="true"]');
  await settings.getByRole("button", { name: /^NG/ }).click();
  const hashToken = settings
    .locator(".monaco-editor .view-lines span span")
    .filter({ hasText: /^"[\da-f]{16}"$/u })
    .first();
  await expect(hashToken).toBeVisible();
  await hashToken.hover();
  // Monacoは非表示のホバー要素も持つため、縮小画像を含むものに絞る。
  const hover = page.locator(".monaco-hover").filter({ has: page.locator("img") });
  const hoverImage = hover.locator("img");
  await expect(hoverImage).toHaveAttribute("src", /^data:image\/jpeg;base64,/u);
  await expect(hover).toContainText(`${localBoard.origin}/img/1.png`);
  // 編集欄の縁で切れず、縮小画像が画面内に表示されている。
  await expect
    .poll(() => hoverImage.evaluate((image) => (image as HTMLImageElement).naturalWidth))
    .toBeGreaterThan(0);
  // 縁で切れたり隠れたりしていれば、画像の中心にある要素は画像にならない。
  await expect
    .poll(() =>
      hoverImage.evaluate((image) => {
        const rect = image.getBoundingClientRect();
        return (
          rect.height > 0 &&
          document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2) === image
        );
      }),
    )
    .toBe(true);
}

/**
 * 類似画像NGの動作を隠す・折りたたむに変えると、似た画像を含むレスだけが隠れる・折りたたまれることを確かめる。
 * 右クリックの登録で作ったぼかしのルールを、設定の文字列で hide・collapse に書き換えてから読み直す。
 */
export async function verifySimilarImageNgResponseAction(
  page: Page,
  localBoard: LocalBoard,
  action: "hide" | "collapse",
): Promise<void> {
  const images = await createTestImages(page);
  localBoard.setImageBody(1, new Uint8Array(images.original), "image/jpeg");
  localBoard.setImageBody(2, new Uint8Array(images.recompressed), "image/jpeg");
  localBoard.setImageBody(3, new Uint8Array(images.other), "image/jpeg");
  localBoard.setDat(
    [
      `名無し<>sage<>2026/10/02(金) 12:00:00 ID:local001<>元の画像 ${localBoard.origin}/img/1.png<>ローカルテストスレッド`,
      `名無し<>sage<>2026/10/02(金) 12:01:00 ID:local002<>再圧縮 ${localBoard.origin}/img/2.png<>`,
      `名無し<>sage<>2026/10/02(金) 12:02:00 ID:local003<>別の画像 ${localBoard.origin}/img/3.png<>`,
      "名無し<>sage<>2026/10/02(金) 12:03:00 ID:local004<>&gt;&gt;1 への返信<>",
    ].join("\n"),
  );

  await openUrl(page, localBoard.threadUrl);
  const panel = page.locator('.content-area__tab-panel[data-active="true"]');
  const article = (resNum: number) => panel.locator(`[data-res-num="${resNum}"]`);
  const thumb = (resNum: number) => article(resNum).locator(".res__thumb--image");
  for (const resNum of [1, 2, 3]) {
    await expect
      .poll(() =>
        thumb(resNum)
          .locator("img")
          .evaluate((image) => (image as HTMLImageElement).naturalWidth),
      )
      .toBeGreaterThan(0);
  }

  await thumb(1).click({ button: "right" });
  await page.getByRole("menuitem", { name: "類似画像NGに登録", exact: true }).click();
  await expect(thumb(1)).toHaveClass(/res__thumb--blurred/);

  // 登録で作られたぼかしのルールを、指定の動作に書き換えて読み直す。labelはぼかしだけで使うため外す。
  const registered = await page.evaluate(() => localStorage.getItem("config_ngwords") ?? "");
  const rewritten = registered.replace(/^blur:\r?\n  label "類似画像"\r?\n/u, `${action}:\n`);
  expect(rewritten).not.toBe(registered);
  await page.evaluate((text) => localStorage.setItem("config_ngwords", text), rewritten);
  await page.reload();
  await openUrl(page, localBoard.threadUrl);

  // 似た画像（元の画像・再圧縮した画像）を含むレスだけが対象になる。
  await expect(panel.locator('[data-res-num="3"]')).toContainText("別の画像");
  // 赤いアンカーにかざすと隠したレスも読めるが、NGの理由になった画像はぼかしたままにする。
  await article(4).locator("a.anchor--ng-target").hover();
  const preview = page.locator(".anchor-preview");
  await expect(preview.locator(".res__body")).toContainText("元の画像");
  await expect(preview.locator(".res__thumb--image")).toHaveClass(/res__thumb--blurred/);
  await page.mouse.move(0, 0);
  await expect(preview).toHaveCount(0);
  if (action === "hide") {
    await expect(article(1)).toHaveCount(0);
    await expect(article(2)).toHaveCount(0);
    return;
  }
  const placeholder = (resNum: number) =>
    panel.locator(`.res--ng-placeholder[data-res-num="${resNum}"]`);
  await expect(placeholder(1)).toBeVisible();
  await expect(placeholder(2)).toBeVisible();
  await expect(article(3)).not.toHaveClass(/res--ng-placeholder/);
  // 折りたたんだレスは、クリックすると本文を表示する。
  await placeholder(1).click();
  await expect(article(1)).toContainText("元の画像");
}
