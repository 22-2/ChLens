import { expect, test } from "./fixtures.mjs";

// 実在のスレッドへ接続しないよう、掲示板への通信はすべてテスト内で応答する。
const THREAD_URL = "https://bbs.eddibb.cc/test/read.cgi/liveedge/1000000006/";

test("目印付きのスレッドURLはChLensで開き、元のタブを閉じる", async ({ page, context }) => {
  await context.route("https://bbs.eddibb.cc/**", (route) =>
    route.request().resourceType() === "document"
      ? route.fulfill({ contentType: "text/html", body: "<body>掲示板のページ</body>" })
      : route.abort(),
  );
  const viewers = () => context.pages().filter((item) => item.url().includes("/view/index.html"));

  const source = await context.newPage();
  // 読み込みの途中でタブが閉じられても、遷移の失敗として扱わない。
  await source.goto(`${THREAD_URL}#chlens`, { waitUntil: "commit" });

  await expect.poll(() => source.isClosed()).toBe(true);
  await expect.poll(() => viewers().length).toBe(1);
  expect(new URL(viewers()[0].url()).searchParams.get("q") ?? THREAD_URL).toBe(THREAD_URL);

  // 2回目は開いている画面を読み直さず、同じ画面に専ブラタブを1つ足す。
  const second = THREAD_URL.replace("1000000006", "1000000007");
  await page.goto(`${second}#chlens`, { waitUntil: "commit" });
  await expect.poll(() => page.isClosed()).toBe(true);
  expect(viewers()).toHaveLength(1);
  await expect(viewers()[0].getByRole("tab")).toHaveCount(2);
});

test("目印のないスレッドURLは、ブラウザのページのまま残す", async ({ page, context }) => {
  await context.route("https://bbs.eddibb.cc/**", (route) =>
    route.fulfill({ contentType: "text/html", body: "<body>掲示板のページ</body>" }),
  );
  await page.goto(THREAD_URL);
  await expect(page.getByText("chlens で開く")).toHaveCount(1);
  expect(page.isClosed()).toBe(false);
});
