import { isTauriAndroidBuild } from "src/app/platform/runtime";
import { useConfigBooleanSetting } from "src/view/browser/hooks/use-config-boolean-setting";

export const THREAD_FILTER_DEFAULT_OPEN_CONFIG_KEY = "thread_filter_default_open";

/** スレッドを開いたときにフィルタバーを開いた状態で始めるかどうか。 */
export function useThreadFilterDefaultOpenSetting(): boolean {
  return useConfigBooleanSetting(THREAD_FILTER_DEFAULT_OPEN_CONFIG_KEY).value;
}

/**
 * フィルタバーを常時表示するかどうか。
 * 変更理由: スマホは閉じる操作を持たないため、設定に関係なく常時表示にする。
 */
export function useThreadFilterPinned(): boolean {
  const isDefaultOpen = useThreadFilterDefaultOpenSetting();
  return isDefaultOpen || isTauriAndroidBuild();
}
