import { useState } from "react";
import { toShortResDate } from "src/view/browser/utils/res-date-display";

interface ResDateProps {
  /** 取得元の日付文字列（年を含む全文）。 */
  rawDate: string;
}

/**
 * レスヘッダの日付。年を省いて一行に収め、ホバーでは全文を title で出し、
 * タップでは全文へ切り替えて確認できるようにする。
 */
export function ResDate({ rawDate }: ResDateProps): React.ReactElement {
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
      {showFull ? rawDate : toShortResDate(rawDate)}
    </span>
  );
}
