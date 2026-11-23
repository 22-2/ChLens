const TAURI_INTERNALS_KEY = "__TAURI_INTERNALS__";

function hasTauriInternals(target: unknown): target is Record<string, unknown> {
  return target != null && TAURI_INTERNALS_KEY in (target as Record<string, unknown>);
}

// Why: keep Tauri runtime detection logic in one place so feature branches do not drift.
export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && hasTauriInternals(window);
}

/** Android向けのビルドかどうかはTauri CLIが渡す対象OSから判定する。 */
export function isTauriAndroidBuild(): boolean {
  return typeof __CHLENS_TAURI_ANDROID_BUILD__ !== "undefined" && __CHLENS_TAURI_ANDROID_BUILD__;
}

// テストやStorybookもHTTP上で動くため、実行環境はWeb版ビルド時に明示する。
export function isWebRuntime(): boolean {
  return typeof __CHLENS_WEB_BUILD__ !== "undefined" && __CHLENS_WEB_BUILD__;
}

/** Web版の静的ファイルを配信元のサブパスから解決する。 */
export function getWebAssetPath(path: string): string {
  const base = typeof __CHLENS_WEB_BASE__ === "undefined" ? "/" : __CHLENS_WEB_BASE__;
  return `${base}${path.replace(/^\/+/, "")}`;
}

// Why: iframe on Tauri does not always receive injected internals; copy from same-origin top window once.
export function inheritTauriInternalsFromTopWindow(): void {
  if (typeof window === "undefined" || self === top || hasTauriInternals(window)) {
    return;
  }

  try {
    if (top != null && hasTauriInternals(top)) {
      (window as unknown as Record<string, unknown>)[TAURI_INTERNALS_KEY] = (
        top as unknown as Record<string, unknown>
      )[TAURI_INTERNALS_KEY];
    }
  } catch {
    // Ignore cross-origin iframe access errors.
  }
}
