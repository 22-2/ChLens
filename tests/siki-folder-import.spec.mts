import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { expect, test } from "./fixtures.mjs";

function threadJson(location: string, title: string, bodies: string[]): string {
  return JSON.stringify({
    location,
    title,
    fetchtime: 1_772_994_993_901,
    thread_array: bodies.map((body, index) => ({
      body,
      num: index + 1,
      id: `id${index + 1}`,
      mname: "名無しさん",
      timestamp: 1_772_994_000_000 + index * 1000,
    })),
  });
}

test("Sikiのlogフォルダを取り込むと、ログ一覧から開けて既読位置も引き継がれる", async ({
  page,
  extensionId,
}) => {
  // Sikiの log フォルダと同じ <ホスト>/<板>/<スレID>.json の構成を、一時フォルダに作る。
  const root = await mkdtemp(path.join(tmpdir(), "chlens-siki-"));
  const logDir = path.join(root, "log");
  try {
    const boardDir = path.join(logDir, "example.com", "boardalpha");
    const unknownSiteDir = path.join(logDir, "animanch.com", "23");
    await mkdir(boardDir, { recursive: true });
    await mkdir(unknownSiteDir, { recursive: true });
    await writeFile(
      path.join(boardDir, "1700000001.json"),
      threadJson("https://example.com/test/read.cgi/boardalpha/1700000001/", "取り込み確認スレ", [
        "一つ目のレス",
        "二つ目のレス",
        "三つ目のレス",
      ]),
    );
    // アプリが対応していない掲示板のログも取り込める。
    await writeFile(
      path.join(unknownSiteDir, "5358957.json"),
      threadJson("https://bbs.example.com/board/5358957/", "対応外掲示板のスレ", ["対応外の本文"]),
    );
    // 取得失敗の記録だけのファイルは、取り込み対象にならず他の取り込みを妨げない。
    await writeFile(
      path.join(boardDir, "9999999999.json"),
      JSON.stringify({ error_html: "404 Not Found", status: 404 }),
    );
    await writeFile(
      path.join(boardDir, "read.db"),
      `${JSON.stringify({ _id: "a", k: "1700000001", l: 1_772_994_959_572, cr: 2 })}\n`,
    );

    await page.goto(`chrome-extension://${extensionId}/view/index.html`);
    await page.keyboard.press("Control+Shift+P");
    await page.getByPlaceholder("コマンドを検索...").fill("Sikiのlogフォルダ");
    const fileChooserPromise = page.waitForEvent("filechooser");
    await page.getByRole("option", { name: /Sikiのlogフォルダをまとめて取り込む/u }).click();
    const fileChooser = await fileChooserPromise;
    await fileChooser.setFiles(logDir);

    // 同じ文言がスクリーンリーダー用の領域にも出るため、トースト本体だけを対象にする。
    await expect(
      page.locator(".browser-toast__title", { hasText: "取り込みが完了しました" }),
    ).toContainText("2件を保存、本文なし1件、既読1件を引き継ぎ");
    // 取得失敗の記録だけのファイルは想定内なので、エラーの通知は出さない。
    await expect(
      page.locator(".browser-toast__title", { hasText: "読み込めませんでした" }),
    ).toHaveCount(0);

    // 取り込んだログはログ一覧に並び、開くと本文が読める。
    await page.keyboard.press("Control+Shift+P");
    await page.getByPlaceholder("コマンドを検索...").fill("ログ検索を開く");
    await page.getByRole("option", { name: /ログ検索を開く/u }).click();
    const panel = page.locator('.content-area__tab-panel[data-active="true"]');
    const title = panel
      .locator(".simple-data-table__title")
      .filter({ hasText: "取り込み確認スレ" });
    await expect(title).toBeVisible();
    await expect(
      panel.locator(".simple-data-table__title").filter({ hasText: "対応外掲示板のスレ" }),
    ).toBeVisible();

    await title.dblclick();
    const thread = page.locator('.content-area__tab-panel[data-active="true"]');
    await expect(thread.locator('[data-res-num="1"]')).toContainText("一つ目のレス");
    await expect(thread.locator('[data-res-num="3"]')).toContainText("三つ目のレス");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
