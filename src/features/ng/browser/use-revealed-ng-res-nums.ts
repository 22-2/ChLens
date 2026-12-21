import { useCallback, useState } from "react";

/**
 * ソフトNGを「表示」したレスの番号を覚える。
 * 範囲外へ外れたレスを描画し直しても、表示した状態を保つため、レス自身ではなく一覧の側で持つ。
 */
export function useRevealedNgResNums(): {
  revealedNgResNums: ReadonlySet<number>;
  handleNgRevealedChange: (resNum: number, revealed: boolean) => void;
} {
  const [revealedNgResNums, setRevealedNgResNums] = useState<ReadonlySet<number>>(new Set());
  const handleNgRevealedChange = useCallback((resNum: number, revealed: boolean) => {
    setRevealedNgResNums((current) => {
      if (current.has(resNum) === revealed) return current;
      const next = new Set(current);
      if (revealed) next.add(resNum);
      else next.delete(resNum);
      return next;
    });
  }, []);
  return { revealedNgResNums, handleNgRevealedChange };
}
