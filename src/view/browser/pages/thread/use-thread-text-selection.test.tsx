import "@testing-library/jest-dom/vitest";

import { act, cleanup, render, screen } from "@testing-library/react";
import { useRef } from "react";
import { useThreadTextSelection } from "src/view/browser/pages/thread/use-thread-text-selection";
import { afterEach, describe, expect, it } from "vite-plus/test";

function SelectionHarness() {
  const rootRef = useRef<HTMLDivElement>(null);
  const isSelecting = useThreadTextSelection(rootRef);
  return (
    <>
      <div ref={rootRef}>
        <p data-testid="inside">スレ本文のレス</p>
        <div data-popup-portal-layer="true">
          <p data-testid="popup">ポップアップのレス</p>
        </div>
      </div>
      <p data-testid="outside">本文の外</p>
      <output data-testid="state">{String(isSelecting)}</output>
    </>
  );
}

function selectText(element: HTMLElement) {
  act(() => {
    const range = document.createRange();
    range.selectNodeContents(element);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    document.dispatchEvent(new Event("selectionchange"));
  });
}

function selectBetween(anchor: HTMLElement, focus: HTMLElement) {
  act(() => {
    window.getSelection()?.setBaseAndExtent(anchor.firstChild!, 1, focus.firstChild!, 1);
    document.dispatchEvent(new Event("selectionchange"));
  });
}

describe("useThreadTextSelection", () => {
  afterEach(() => {
    window.getSelection()?.removeAllRanges();
    cleanup();
  });

  it("本文の文字を選んでいる間だけ true になり、選択を解くと false に戻る", () => {
    render(<SelectionHarness />);
    expect(screen.getByTestId("state")).toHaveTextContent("false");

    selectText(screen.getByTestId("inside"));
    expect(screen.getByTestId("state")).toHaveTextContent("true");

    act(() => {
      window.getSelection()?.removeAllRanges();
      document.dispatchEvent(new Event("selectionchange"));
    });
    expect(screen.getByTestId("state")).toHaveTextContent("false");
  });

  it("本文の外を選んでいるときは止めない", () => {
    render(<SelectionHarness />);
    selectText(screen.getByTestId("outside"));
    expect(screen.getByTestId("state")).toHaveTextContent("false");
  });

  it("ポップアップの文字を選んでいるときは止めない", () => {
    render(<SelectionHarness />);
    selectText(screen.getByTestId("popup"));
    expect(screen.getByTestId("state")).toHaveTextContent("false");
  });

  it("ポップアップから始めた選択が本文へはみ出しても止めない", () => {
    render(<SelectionHarness />);
    selectBetween(screen.getByTestId("popup"), screen.getByTestId("inside"));
    expect(screen.getByTestId("state")).toHaveTextContent("false");
  });

  it("本文から始めた選択がポップアップへ及んでいるときは止める", () => {
    render(<SelectionHarness />);
    selectBetween(screen.getByTestId("inside"), screen.getByTestId("popup"));
    expect(screen.getByTestId("state")).toHaveTextContent("true");
  });
});
