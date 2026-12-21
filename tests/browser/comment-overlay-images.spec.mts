import path from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test } from "@playwright/test";
import { createServer } from "vite-plus";

test("同じレスの画像を実際の取得とアニメーションで順番に流す", async ({ page }) => {
  const root = fileURLToPath(new URL("../..", import.meta.url));
  const server = await createServer({
    configFile: false,
    root,
    resolve: {
      alias: [
        {
          find: /^src\/app\/platform(?:\/index)?$/,
          replacement: path.join(root, "tests/browser/fixtures/external-link-platform.ts"),
        },
        { find: /^src\//, replacement: `${path.join(root, "src")}/` },
        { find: /^packages\//, replacement: `${path.join(root, "packages")}/` },
        { find: "@chlen/chlib", replacement: path.join(root, "packages/chlib/src/index.ts") },
      ],
    },
    server: { host: "127.0.0.1", port: 0, hmr: false, watch: null },
  });
  try {
    await server.listen();
    await page.route("https://example.test/*.png", (route) =>
      route.fulfill({
        contentType: "image/svg+xml",
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="60"><rect width="100" height="60"/></svg>',
      }),
    );
    await page.goto(
      `${server.resolvedUrls!.local[0]}tests/browser/fixtures/comment-overlay-images.html`,
    );
    const images = page.getByTestId("comment-overlay-image");
    await expect(images.first()).toHaveAttribute("src", "https://example.test/one.png");
    await expect(images.first()).toHaveCSS("visibility", "visible");
    await expect(images).toHaveCount(2, { timeout: 5_000 });
    await expect(images.nth(1)).toHaveAttribute("src", "https://example.test/two.png");
    await expect(images.nth(1)).toHaveCSS("visibility", "visible");
    const first = await images.first().boundingBox();
    const second = await images.nth(1).boundingBox();
    expect(first).not.toBeNull();
    expect(second).not.toBeNull();
    expect(first!.x + first!.width).toBeLessThanOrEqual(second!.x + 2);
    await expect(images).toHaveCount(0, { timeout: 12_000 });
  } finally {
    await server.close();
  }
});
