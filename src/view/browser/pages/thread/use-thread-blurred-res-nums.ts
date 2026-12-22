import { useMemo } from "react";
import type { useThreadData } from "src/features/thread/browser/use-thread-data";
import { buildBlurredResSet } from "src/view/browser/utils/thread-emphasis";

import type { useImageBlurConfig } from "./use-image-blur-config";

type ThreadDataResult = ReturnType<typeof useThreadData>;

/**
 * 語句によるぼかしの対象になるレスを求め、本文と画像一覧で同じ判定を使う。
 * 類似画像NGは画像ごとの判定なので含めない。結果は useThreadData がレスの imageBlurReasons に付ける。
 */
export function useThreadBlurredResNums({
  responses,
  indexes,
  imageBlurConfig,
}: {
  responses: ThreadDataResult["responses"];
  indexes: ThreadDataResult["indexes"];
  imageBlurConfig: ReturnType<typeof useImageBlurConfig>;
}) {
  return useMemo(() => {
    if (!imageBlurConfig.enabled) return new Set<number>();
    return buildBlurredResSet(responses, indexes.repIndex, imageBlurConfig.harmfulWordPattern);
  }, [imageBlurConfig, indexes.repIndex, responses]);
}
