import { useConfigBooleanSetting } from "src/view/browser/hooks/use-config-boolean-setting";

export const THREAD_COMPACT_LAYOUT_CONFIG_KEY = "thread_compact_layout";

/**
 * レスのコンパクト表示（返信先の1行化など）が有効かを返す。
 * 変更理由: 通常表示と好みで切り替えられるよう、表示形式（通常/ライブチャット風）とは独立した設定にする。
 * ライブチャット風の表示とも組み合わせて使える。
 */
export function useThreadCompactLayout(): boolean {
  return useConfigBooleanSetting(THREAD_COMPACT_LAYOUT_CONFIG_KEY).value;
}
