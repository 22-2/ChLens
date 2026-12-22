import { readFile } from "node:fs/promises";

import { expect, type Page, test } from "@playwright/test";

// 拡張APIや掲示板への接続を使わず、生成HTMLの初期描画だけを実ブラウザで検証する。
async function inspectBeforeStyles(
  page: Page,
  savedTheme: string | null,
  systemTheme: "light" | "dark",
  pauseThemeInit: boolean,
  inspect: () => Promise<void>,
  savedScheme: string | null = null,
): Promise<void> {
  const pendingAssets = Promise.withResolvers<void>();
  await page.emulateMedia({ colorScheme: systemTheme });
  await page.addInitScript(
    ({ theme, scheme }) => {
      if (theme !== null) localStorage.setItem("config_theme_id", theme);
      if (scheme !== null) localStorage.setItem("config_color_scheme_id", scheme);
    },
    { theme: savedTheme, scheme: savedScheme },
  );
  await page.route("http://example.com/**", async (route) => {
    const pathname = new URL(route.request().url()).pathname;
    if (pathname === "/browser.js") {
      await route.fulfill({ contentType: "text/javascript", body: "" });
      return;
    }
    if (pathname === "/browser.css" || (pauseThemeInit && pathname === "/theme-init.js")) {
      await pendingAssets.promise;
    }
    const file = new URL(`../debug/chrome${pathname}`, import.meta.url);
    await route.fulfill({
      contentType: pathname.endsWith(".js")
        ? "text/javascript"
        : pathname.endsWith(".css")
          ? "text/css"
          : "text/html",
      body: await readFile(file),
    });
  });

  try {
    await page.goto("http://example.com/view/index.html", { waitUntil: "commit" });
    await expect(page.locator('script[src="../theme-init.js"]')).toBeAttached();
    if (!pauseThemeInit) {
      await expect(page.locator("html")).toHaveAttribute("data-theme", /^(light|dark)$/);
    }
    await inspect();
  } finally {
    pendingAssets.resolve();
    await page.waitForLoadState("load");
  }
}

async function hasDarkCanvas(page: Page): Promise<boolean> {
  // Canvasはブラウザが実際に選んだページ背景色。属性の設定だけでは白画面を検出できない。
  const color = await page.evaluate(() => {
    const probe = document.createElement("span");
    probe.style.color = "Canvas";
    document.documentElement.append(probe);
    const canvasColor = getComputedStyle(probe).color;
    probe.remove();
    return canvasColor;
  });
  const channels = (color.match(/\d+/g) ?? []).slice(0, 3);
  expect(channels).toHaveLength(3);
  return channels.every((channel) => Number(channel) < 128);
}

test("追加テーマの配色はルートとブラウザーシェルの両方へ反映される", async ({ page }) => {
  await page.setContent('<div class="browser-shell" data-theme="dark"></div>');
  await page.addStyleTag({ content: await readFile("debug/chrome/browser.css", "utf8") });
  const colors = await page.evaluate(() => {
    document.documentElement.dataset.theme = "dark";
    document.documentElement.dataset.colorScheme = "midnight";
    const shell = document.querySelector(".browser-shell")!;
    return [document.documentElement, shell].map((element) =>
      getComputedStyle(element).getPropertyValue("--sys-color-surface").trim(),
    );
  });
  expect(colors).toEqual(["#10131a", "#10131a"]);
});

test("ミッドナイトのライト基調は明るい背景と濃い文字になる", async ({ page }) => {
  await page.setContent('<div class="browser-shell" data-theme="light"></div>');
  await page.addStyleTag({ content: await readFile("debug/chrome/browser.css", "utf8") });
  const colors = await page.evaluate(() => {
    document.documentElement.dataset.theme = "light";
    document.documentElement.dataset.colorScheme = "midnight";
    const style = getComputedStyle(document.querySelector(".browser-shell")!);
    return [
      style.getPropertyValue("--sys-color-surface").trim(),
      style.getPropertyValue("--sys-color-text").trim(),
    ];
  });
  expect(colors).toEqual(["#f7f8fd", "#202738"]);
});

test("テーマスクリプトの読み込み前からOSのダーク配色で背景を描画する", async ({ page }) => {
  await inspectBeforeStyles(page, null, "dark", true, async () => {
    expect(await hasDarkCanvas(page)).toBe(true);
  });
});

for (const scenario of [
  {
    name: "OSがライトでも保存済みミッドナイトを優先する",
    saved: "midnight",
    system: "light",
    dark: true,
  },
  {
    name: "OSがライトでも保存済みダーク設定を優先する",
    saved: "dark",
    system: "light",
    dark: true,
  },
  {
    name: "OSがダークでも保存済みライト設定を優先する",
    saved: "light",
    system: "dark",
    dark: false,
  },
  {
    name: "OSがダークでもライトの旧IDの保存値をライトとして扱う",
    saved: "default",
    system: "dark",
    dark: false,
  },
  {
    name: "未知の保存値ならOSのダーク設定に従う",
    saved: "unknown-theme",
    system: "dark",
    dark: true,
  },
  { name: "未設定ならOSのダーク設定に従う", saved: null, system: "dark", dark: true },
] as const) {
  test(`CSSの読み込み前に${scenario.name}`, async ({ page }) => {
    await inspectBeforeStyles(page, scenario.saved, scenario.system, false, async () => {
      expect(await hasDarkCanvas(page)).toBe(scenario.dark);
      if (scenario.saved === "midnight") {
        await expect(page.locator("html")).toHaveAttribute("data-color-scheme", "midnight");
      }
    });
  });
}

test("ライト基調とミッドナイト配色を別々に初期描画へ反映する", async ({ page }) => {
  await inspectBeforeStyles(
    page,
    "light",
    "dark",
    false,
    async () => {
      await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
      await expect(page.locator("html")).toHaveAttribute("data-color-scheme", "midnight");
      expect(await hasDarkCanvas(page)).toBe(false);
    },
    "midnight",
  );
});

test("アクセント色はカラースキームとは独立して選べ、ルートとシェルの両方へ反映される", async ({
  page,
}) => {
  await page.setContent('<div class="browser-shell" data-theme="dark"></div>');
  await page.addStyleTag({ content: await readFile("debug/chrome/browser.css", "utf8") });
  const readAccents = (accent: string) =>
    page.evaluate((nextAccent) => {
      document.documentElement.dataset.theme = "dark";
      document.documentElement.dataset.colorScheme = "midnight";
      document.documentElement.dataset.accent = nextAccent;
      const shell = document.querySelector(".browser-shell")!;
      return [document.documentElement, shell].map((element) =>
        getComputedStyle(element).getPropertyValue("--sys-color-accent").trim(),
      );
    }, accent);

  // 選んだ色は、ミッドナイトの既定のアクセントより優先される。
  expect(await readAccents("red")).toEqual(["#ef4444", "#ef4444"]);
  // 「カラースキームに合わせる」では、従来どおりカラースキームのアクセントを使う。
  expect(await readAccents("default")).toEqual(["#625aba", "#625aba"]);
});

test("アクセント色の上に載せる文字は、明るい色だけ暗くする", async ({ page }) => {
  await page.setContent("<div></div>");
  await page.addStyleTag({ content: await readFile("debug/chrome/browser.css", "utf8") });
  const readForeground = (accent: string) =>
    page.evaluate((nextAccent) => {
      document.documentElement.dataset.theme = "light";
      document.documentElement.dataset.accent = nextAccent;
      return getComputedStyle(document.documentElement)
        .getPropertyValue("--sys-color-accent-fg")
        .trim();
    }, accent);

  expect(await readForeground("blue")).toBe("#fff");
  expect(await readForeground("yellow")).toBe("#202124");
});

test("保存済みのアクセント色を初期描画へ反映する", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("config_accent_color_id", "teal"));
  await inspectBeforeStyles(page, "dark", "dark", false, async () => {
    await expect(page.locator("html")).toHaveAttribute("data-accent", "teal");
  });
});

test("アクセント色を選ぶとアンカーとIDも同じ文字色になり、レス番号は控えめな色を保つ", async ({
  page,
}) => {
  await page.setContent('<div class="browser-shell" data-theme="dark"></div>');
  await page.addStyleTag({ content: await readFile("debug/chrome/browser.css", "utf8") });
  const readColors = (accent: string) =>
    page.evaluate((nextAccent) => {
      document.documentElement.dataset.theme = "dark";
      document.documentElement.dataset.accent = nextAccent;
      const style = getComputedStyle(document.querySelector(".browser-shell")!);
      return {
        accentText: style.getPropertyValue("--sys-color-accent-text").trim(),
        textMuted: style.getPropertyValue("--sys-color-text-muted").trim(),
        resNum: style.getPropertyValue("--sys-color-res-num").trim(),
        replyLink: style.getPropertyValue("--sys-color-res-reply-link").trim(),
        // アンカー（>>1）とリンクが使う色。
        tableLink: style.getPropertyValue("--sys-color-table-link").trim(),
        // IDの色の起点。連投バッヂの枠はIDの色を引き継ぐ。
        idCool: style.getPropertyValue("--sys-color-res-id-cool").trim(),
      };
    }, accent);

  const chosen = await readColors("rose");
  // レス番号は全レスに付くため、アクセント色を選んでも染めない。
  expect(chosen.resNum).toBe(chosen.textMuted);
  expect(chosen.resNum).not.toBe(chosen.accentText);
  expect(chosen.replyLink).toBe(chosen.accentText);
  expect(chosen.tableLink).toBe(chosen.accentText);
  expect(chosen.idCool).toBe(chosen.accentText);
  // 「カラースキームに合わせる」では、従来のリンク色のまま変えない。
  const scheme = await readColors("default");
  expect(scheme.resNum).toBe(chosen.resNum);
  expect(scheme.tableLink).not.toBe(chosen.tableLink);
  expect(scheme.idCool).not.toBe(chosen.idCool);
});

test("明るいアクセント色でも、暗い固定色の上に載せる文字は白のまま", async ({ page }) => {
  await page.setContent('<div class="browser-shell" data-theme="dark"></div>');
  await page.addStyleTag({ content: await readFile("debug/chrome/browser.css", "utf8") });
  const colors = await page.evaluate(() => {
    document.documentElement.dataset.theme = "dark";
    document.documentElement.dataset.accent = "yellow";
    const style = getComputedStyle(document.querySelector(".browser-shell")!);
    return {
      // アクセントの塗りの上の文字は、明るい黄に合わせて暗くなる。
      accentFg: style.getPropertyValue("--sys-color-accent-fg").trim(),
      // メディアビューアのボタンやサムネイルのバッジなど、暗い固定色の上の文字は変えない。
      onDark: style.getPropertyValue("--sys-color-fg-on-dark").trim(),
    };
  });

  expect(colors.accentFg).not.toBe("#fff");
  expect(colors.onDark).toBe("#fff");
});
