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
    const image = page.getByTestId("comment-overlay-image");
    await expect(image).toHaveAttribute("src", "https://example.test/one.png");
    await expect(image).toHaveCSS("visibility", "visible");
    await expect(image).toHaveAttribute("src", "https://example.test/two.png", { timeout: 12_000 });
    await expect(image).toHaveCSS("visibility", "visible");
    await expect(image).toHaveCount(0, { timeout: 12_000 });
  } finally {
    await server.close();
  }
});
