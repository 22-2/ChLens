import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vite-plus/test";

import { ResDate } from "./ResDate";

const FULL_DATE = "2026/12/07(月) 12:34:56";
const SHORT_DATE = "12/07(月) 12:34:56";

describe("レスヘッダの日付表示", () => {
  afterEach(() => {
    cleanup();
  });

  it("年を省いて表示し、全文はホバーの title で確かめられる", () => {
    render(<ResDate rawDate={FULL_DATE} />);
    const date = screen.getByText(SHORT_DATE);
    expect(date.getAttribute("title")).toBe(FULL_DATE);
  });

  it("タップしても表示は切り替わらない", () => {
    render(<ResDate rawDate={FULL_DATE} />);
    const date = screen.getByText(SHORT_DATE);

    fireEvent.click(date);

    expect(date.textContent).toBe(SHORT_DATE);
  });

  it("時刻だけの表示でも、全文はホバーの title で確かめられる", () => {
    render(<ResDate rawDate={FULL_DATE} timeOnly />);
    const time = screen.getByText("12:34:56");
    expect(time.getAttribute("title")).toBe(FULL_DATE);
  });

  it("時刻を読み取れない形式では年なしの日付を出す", () => {
    render(<ResDate rawDate="12/07(月) 12:34" timeOnly />);
    expect(screen.getByText("12/07(月) 12:34")).toBeTruthy();
  });
});
