import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { AccentColorControl } from "src/view/browser/ui/AccentColorControl";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

describe("AccentColorControl", () => {
  afterEach(cleanup);

  it("閉じている間は現在の色の名前だけを表示する", () => {
    render(<AccentColorControl id="accent" value="teal" onValueChange={vi.fn()} />);

    expect(screen.getByRole("button", { name: "ティール" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "赤" })).toBeNull();
  });

  it("未選択や不明な値はカラースキームに合わせる表示にする", () => {
    render(<AccentColorControl id="accent" value="unknown" onValueChange={vi.fn()} />);

    expect(screen.getByRole("button", { name: "カラースキームに合わせる" })).toBeTruthy();
  });

  it("開くと選択中の色だけを押下状態にして一覧を出す", () => {
    render(<AccentColorControl id="accent" value="teal" onValueChange={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "ティール" }));

    expect(
      screen
        .getAllByRole("button", { name: "ティール" })
        .some((button) => button.getAttribute("aria-pressed") === "true"),
    ).toBe(true);
    expect(screen.getByRole("button", { name: "赤" }).getAttribute("aria-pressed")).toBe("false");
  });

  it("色見本を押すとその色のIDで通知してポップアップを閉じる", () => {
    const onValueChange = vi.fn();
    render(<AccentColorControl id="accent" value="default" onValueChange={onValueChange} />);
    fireEvent.click(screen.getByRole("button", { name: "カラースキームに合わせる" }));

    fireEvent.click(screen.getByRole("button", { name: "バイオレット" }));

    expect(onValueChange).toHaveBeenLastCalledWith("violet");
    expect(screen.queryByRole("button", { name: "バイオレット" })).toBeNull();
  });
});
