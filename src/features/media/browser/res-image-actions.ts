import { useImageUnblurStore } from "./use-image-unblur-store";
import { useMediaImageStore } from "./use-media-image-store";

/** レスの画像のぼかし。語句の判定はレスの画像すべてに、類似画像NGは似ていた画像だけに掛かる。 */
export interface ResImageBlur {
  /** 語句の判定で、レスの画像をすべてぼかすか。 */
  isResBlurred: boolean;
  /** 類似画像NGでぼかす画像のURLと、その理由。 */
  imageBlurReasons?: ReadonlyMap<string, string>;
}

/** ぼかしの対象になる画像か。利用者が解除したかどうかは見ない。 */
export function isImageBlurTarget(
  url: string,
  { isResBlurred, imageBlurReasons }: ResImageBlur,
): boolean {
  return isResBlurred || (imageBlurReasons?.has(url) ?? false);
}

/** レスの画像のうち、ぼかしの対象で、解除がまだ済んでいないもの。 */
export function filterStillBlurredImageUrls(urls: readonly string[], blur: ResImageBlur): string[] {
  const { unblurredKeys } = useImageUnblurStore.getState();
  return urls.filter((url) => isImageBlurTarget(url, blur) && !unblurredKeys.has(url));
}

/** レスの画像のうち、取得が済んで表示中のもの。破棄できる画像の絞り込みに使う。 */
export function filterLoadedImageUrls(urls: readonly string[]): string[] {
  const { images } = useMediaImageStore.getState();
  return urls.filter((url) => images.get(url)?.status === "loaded");
}

export function unblurImages(urls: readonly string[]): void {
  useImageUnblurStore.getState().unblurImages(urls);
}

/** 取得済みの画像をまとめて破棄し、破棄できた枚数を返す。 */
export function discardLoadedImages(urls: readonly string[]): number {
  const { discardImage } = useMediaImageStore.getState();
  return urls.filter((url) => discardImage(url)).length;
}
