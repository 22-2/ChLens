import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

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

  it("タップすると全文に切り替わり、もう一度タップすると年なしに戻る", () => {
    render(<ResDate rawDate={FULL_DATE} />);
    const date = screen.getByText(SHORT_DATE);

    fireEvent.click(date);
    expect(date.textContent).toBe(FULL_DATE);

    fireEvent.click(date);
    expect(date.textContent).toBe(SHORT_DATE);
  });

  it("日付のタップはレス全体のタップ操作を呼ばせない", () => {
    const onResTap = vi.fn();
    render(
      <div onClick={onResTap}>
        <ResDate rawDate={FULL_DATE} />
      </div>,
    );

    fireEvent.click(screen.getByText(SHORT_DATE));

    expect(onResTap).not.toHaveBeenCalled();
  });
});
