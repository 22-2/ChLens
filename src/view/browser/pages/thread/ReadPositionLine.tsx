import { getReadPositionLabel } from "src/view/browser/pages/thread/use-thread-read-boundary";

/** 自動記録では未読の始まり、手動記録では指定した既読位置を示す。 */
export function ReadPositionLine({ mode }: { mode: "auto" | "manual" }) {
  const label = getReadPositionLabel(mode);
  // 変更理由: 以前は再生位置線と同じクラス（青）を使い、2本の線を色で見分けられなかった。
  // ミニマップの既読線と同じ緑の意味トークンを使う専用クラスへ分ける。
  return (
    <div className="thread-page__read-position" role="separator" aria-label={label}>
      <span>{label}</span>
    </div>
  );
}
