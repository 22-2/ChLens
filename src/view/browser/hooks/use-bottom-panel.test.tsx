import "@testing-library/jest-dom/vitest";

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import React from "react";
import { BottomPanelProvider, useBottomPanel } from "src/view/browser/hooks/use-bottom-panel";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

const PanelProbe: React.FC = () => {
  const { isOpen, openWritePanelWithText, writePanelInsertRequest, togglePanel } = useBottomPanel();

  return (
    <>
      <output data-testid="insert">{writePanelInsertRequest?.text}</output>
      <output data-testid="open">{String(isOpen)}</output>
      <button onClick={togglePanel}>書き込み</button>
      <button onClick={() => openWritePanelWithText(">>10\n")}>返信</button>
    </>
  );
};

describe("use-bottom-panel", () => {
  afterEach(() => {
    cleanup();
  });

  it("1つのボタンで開閉し、開閉のたびに状態を保存する", () => {
    const onLayoutChange = vi.fn();
    render(
      <BottomPanelProvider onLayoutChange={onLayoutChange}>
        <PanelProbe />
      </BottomPanelProvider>,
    );
    const toggle = screen.getByRole("button", { name: "書き込み" });

    expect(screen.getByTestId("open")).toHaveTextContent("false");
    fireEvent.click(toggle);
    expect(screen.getByTestId("open")).toHaveTextContent("true");
    expect(onLayoutChange).toHaveBeenLastCalledWith({ isOpen: true });
    fireEvent.click(toggle);
    expect(screen.getByTestId("open")).toHaveTextContent("false");
    expect(onLayoutChange).toHaveBeenLastCalledWith({ isOpen: false });
  });

  it("前回開いていたペインでは開いた状態から始める", () => {
    render(
      <BottomPanelProvider layout={{ isOpen: true }}>
        <PanelProbe />
      </BottomPanelProvider>,
    );

    expect(screen.getByTestId("open")).toHaveTextContent("true");
  });

  it("返信ではパネルを開いて追記を要求し、表示中にもう一度返信しても閉じない", () => {
    render(
      <BottomPanelProvider>
        <PanelProbe />
      </BottomPanelProvider>,
    );
    const reply = screen.getByRole("button", { name: "返信" });

    fireEvent.click(reply);
    expect(screen.getByTestId("open")).toHaveTextContent("true");
    expect(screen.getByTestId("insert")).toHaveTextContent(">>10");
    fireEvent.click(reply);
    expect(screen.getByTestId("open")).toHaveTextContent("true");
  });
});
