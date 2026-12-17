import { splitResDate, toShortResDate } from "src/view/browser/utils/res-date-display";

interface ResDateProps {
  /** 取得元の日付文字列（年を含む全文）。 */
  rawDate: string;
  /** 時刻だけを出す。日付は区切り行で示す。読めない形式は年なしの日付へ戻す。 */
  timeOnly?: boolean;
}

/**
 * レスヘッダの日付。年を省いて一行に収め、全文はホバー（title）だけで見せる。
 * 変更理由: クリックで全文へ切り替えると表示の幅が変わり、レス全体のタップとも紛らわしいため、
 * 切り替えはなくしてツールチップに一本化した。
 */
export function ResDate({ rawDate, timeOnly = false }: ResDateProps): React.ReactElement {
  return (
    <span className="res__date" title={rawDate}>
      {formatResDate(rawDate, timeOnly)}
    </span>
  );
}

function formatResDate(rawDate: string, timeOnly: boolean): string {
  if (!timeOnly) return toShortResDate(rawDate);
  return splitResDate(rawDate)?.time ?? toShortResDate(rawDate);
}
