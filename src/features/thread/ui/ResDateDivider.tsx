import React from "react";

interface ResDateDividerProps {
  /** 区切りの日付。ホバーで全文を見られるレスの時刻とは別に、その日の最初のレスの上に置く。 */
  date: string;
}

/** コンパクト表示で、日付が切り替わる位置に置く区切り行。 */
export const ResDateDivider: React.FC<ResDateDividerProps> = ({ date }) => (
  <div className="res-date-divider" role="separator">
    <span className="res-date-divider__label">{date}</span>
  </div>
);

/** 日付が切り替わるレスの上にだけ区切り行を置く。date がなければレスをそのまま返す。 */
export const ResWithDateDivider: React.FC<{
  date: string | undefined;
  children: React.ReactNode;
}> = ({ date, children }) => (
  <>
    {date ? <ResDateDivider date={date} /> : null}
    {children}
  </>
);
