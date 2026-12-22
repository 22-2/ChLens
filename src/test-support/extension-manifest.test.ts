// @vitest-environment node
import sourceManifest from "src/manifest.json";
import { describe, expect, it } from "vite-plus/test";

import { createExtensionManifest } from "../../scripts/extension-manifest";

// 変更理由: background.test.ts は拡張APIをモックするため、manifestの権限が足りずに実機で
// APIが undefined になっても気づけない。backgroundが使うAPIの権限をここに並べて確かめる。
// background.ts（MCP中継を含む）で新しい拡張APIを使うときは、対応する権限をここへ足す。
const BACKGROUND_PERMISSIONS = ["alarms", "storage", "tabs", "webRequest"];

describe("配布用のmanifest", () => {
  it.each(["chrome", "firefox"] as const)("%s版に、backgroundが使う権限を残す", (platform) => {
    const { permissions } = createExtensionManifest(platform, sourceManifest);

    expect(permissions).toEqual(expect.arrayContaining(BACKGROUND_PERMISSIONS));
  });

  it("Chrome版では、通常の拡張機能が使えないwebRequestBlockingだけを権限から外す", () => {
    const { permissions } = createExtensionManifest("chrome", sourceManifest);

    expect(permissions).toEqual(
      sourceManifest.permissions.filter((name) => name !== "webRequestBlocking"),
    );
  });

  it("元のmanifestを書き換えず、プラットフォームごとのbackgroundの起動方法を選ぶ", () => {
    const before = structuredClone(sourceManifest);

    const chrome = createExtensionManifest("chrome", sourceManifest);
    const firefox = createExtensionManifest("firefox", sourceManifest);

    expect(chrome.background).toEqual({ service_worker: "background.js" });
    expect(firefox.background).toEqual({ scripts: ["background.js"] });
    expect(firefox.permissions).toEqual(expect.arrayContaining(sourceManifest.host_permissions));
    expect(sourceManifest).toEqual(before);
  });
});
