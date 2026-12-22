/** 拡張機能として配布するプラットフォーム。Web版の試用ビルドなどは共通のmanifestをそのまま使う。 */
export type ExtensionPlatform = "chrome" | "firefox";

/** src/manifest.json のうち、プラットフォームごとに書き換える項目。それ以外はそのまま出力する。 */
export interface ExtensionManifest {
  manifest_version: number;
  permissions: string[];
  background: { scripts?: string[]; service_worker?: string };
  content_security_policy: string | { extension_pages: string };
  web_accessible_resources: string[] | { resources: string[] }[];
  host_permissions?: string[];
  action?: unknown;
  browser_action?: unknown;
  applications?: unknown;
  declarative_net_request?: unknown;
  incognito?: string;
  minimum_chrome_version?: string;
  update_url?: string;
}

function toChromeManifest(source: ExtensionManifest): ExtensionManifest {
  const manifest = structuredClone(source);
  // 変更理由: Manifest V3のwebRequestBlockingは、管理者がポリシーで配布した拡張機能でしか使えない。
  // 応答ヘッダーを見るだけの webRequest は通常の拡張機能でも使え、background.ts が書き込み結果の
  // 取得に使う。一緒に外すと browser.webRequest が undefined になるため、残す。
  manifest.permissions = manifest.permissions.filter((name) => name !== "webRequestBlocking");
  delete manifest.background.scripts;
  delete manifest.applications;
  return manifest;
}

function toFirefoxManifest(source: ExtensionManifest): ExtensionManifest {
  const manifest = structuredClone(source);
  manifest.manifest_version = 2;
  delete manifest.update_url;
  delete manifest.minimum_chrome_version;
  if (typeof manifest.content_security_policy !== "string") {
    manifest.content_security_policy = manifest.content_security_policy.extension_pages;
  }
  delete manifest.incognito;
  manifest.permissions = [
    ...manifest.permissions.filter((name) => name !== "declarativeNetRequest"),
    ...(manifest.host_permissions ?? []),
  ];
  delete manifest.declarative_net_request;
  delete manifest.background.service_worker;
  delete manifest.host_permissions;
  manifest.browser_action = manifest.action;
  delete manifest.action;
  manifest.web_accessible_resources = manifest.web_accessible_resources.flatMap((entry) =>
    typeof entry === "string" ? entry : entry.resources,
  );
  return manifest;
}

/** 共通の src/manifest.json から、プラットフォームごとに配布するmanifestを作る。 */
export function createExtensionManifest(
  platform: ExtensionPlatform,
  source: ExtensionManifest,
): ExtensionManifest {
  return platform === "chrome" ? toChromeManifest(source) : toFirefoxManifest(source);
}
