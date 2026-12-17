import { useState } from "react";
import { splitResDate, toShortResDate } from "src/view/browser/utils/res-date-display";

interface ResDateProps {
  /** 取得元の日付文字列（年を含む全文）。 */
  rawDate: string;
  /** 時刻だけを出す。日付は区切り行で示し、ホバーとタップで全文を見られる。読めない形式は年なしの日付へ戻す。 */
  timeOnly?: boolean;
}

/**
 * レスヘッダの日付。年を省いて一行に収め、ホバーでは全文を title で出し、
 * タップでは全文へ切り替えて確認できるようにする。
 */
export function ResDate({ rawDate, timeOnly = false }: ResDateProps): React.ReactElement {
  const [showFull, setShowFull] = useState(false);
  return (
    <span
      className="res__date"
      title={rawDate}
      onClick={(event) => {
        // レス全体のタップ（返信ツリーを開く操作）とは分け、日付の表示だけを切り替える。
        event.stopPropagation();
        setShowFull((current) => !current);
      }}
    >
      {showFull ? rawDate : formatResDate(rawDate, timeOnly)}
    </span>
  );
}

function formatResDate(rawDate: string, timeOnly: boolean): string {
  if (!timeOnly) return toShortResDate(rawDate);
  return splitResDate(rawDate)?.time ?? toShortResDate(rawDate);
}
