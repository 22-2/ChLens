import { type RefObject, useCallback, useState } from "react";

/**
 * 移動前の状態を控え、「戻る」で動画とのずれを元に戻す。
 *
 * 変更理由: 動画は移動した後も進むので、移動前の時刻をそのまま使うと、確かめていた時間だけ
 * 実況が遅れる。時刻ではなく「再生位置 − 再生で進んだ秒数」を控えると、移動して8秒見てから
 * 戻しても、8秒進んだ位置へ戻れる。
 */
export function useReplayMoveHistory(
  position: RefObject<number>,
  playedSeconds: RefObject<number>,
) {
  const [offsets, setOffsets] = useState<readonly number[]>([]);
  const rememberMove = useCallback(() => {
    const offset = position.current - playedSeconds.current;
    setOffsets((current) => [...current, offset]);
  }, [playedSeconds, position]);
  /** 最後の移動の控えを1つ取り出し、いま戻るべき再生位置を返す。控えがなければnull。 */
  const takeReturnPosition = useCallback(() => {
    const offset = offsets.at(-1);
    if (offset === undefined) return null;
    setOffsets((current) => current.slice(0, -1));
    return offset + playedSeconds.current;
  }, [offsets, playedSeconds]);
  const resetMoveHistory = useCallback(() => setOffsets([]), []);
  return { canUndoMove: offsets.length > 0, rememberMove, takeReturnPosition, resetMoveHistory };
}
