/** 基調と配色は独立して選べる。各配色はライトとダークの両方を定義する。 */
export const COLOR_SCHEMES = [
  { id: "default", title: "標準" },
  { id: "midnight", title: "ミッドナイト" },
  { id: "berry", title: "ベリー" },
] as const;

/**
 * アクセント色は基調・カラースキームとは独立して選ぶ。`default` はカラースキームが決める色のままにし、
 * それ以外はTailwind CSSの500番台を基準色にする（値は tokens.css の `--ref-color-accent-*-500`）。
 */
export const ACCENT_COLORS = [
  { id: "default", title: "カラースキームに合わせる" },
  { id: "red", title: "赤" },
  { id: "orange", title: "オレンジ" },
  { id: "amber", title: "アンバー" },
  { id: "yellow", title: "黄" },
  { id: "lime", title: "ライム" },
  { id: "green", title: "緑" },
  { id: "emerald", title: "エメラルド" },
  { id: "teal", title: "ティール" },
  { id: "cyan", title: "シアン" },
  { id: "sky", title: "スカイ" },
  { id: "blue", title: "青" },
  { id: "indigo", title: "インディゴ" },
  { id: "violet", title: "バイオレット" },
  { id: "purple", title: "紫" },
  { id: "fuchsia", title: "フクシア" },
  { id: "pink", title: "ピンク" },
  { id: "rose", title: "ローズ" },
  { id: "slate", title: "スレート" },
] as const;

export type ThemeId = "system" | "light" | "dark";
export type ColorSchemeId = (typeof COLOR_SCHEMES)[number]["id"];
export type AccentColorId = (typeof ACCENT_COLORS)[number]["id"];
export type ResolvedTheme = "light" | "dark";

export function parseThemeId(raw: string | null | undefined): ThemeId {
  if (raw === "default") return "light";
  // 分離前のミッドナイトはダーク基調だった。
  if (raw === "midnight") return "dark";
  return raw === "light" || raw === "dark" ? raw : "system";
}

export function parseColorSchemeId(raw: string | null | undefined): ColorSchemeId {
  return COLOR_SCHEMES.find((scheme) => scheme.id === raw)?.id ?? "default";
}

export function parseAccentColorId(raw: string | null | undefined): AccentColorId {
  return ACCENT_COLORS.find((accent) => accent.id === raw)?.id ?? "default";
}
