import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { AccentColorControl } from "src/view/browser/ui/AccentColorControl";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

describe("AccentColorControl", () => {
  afterEach(cleanup);

  it("選択中の色だけを押下状態にする", () => {
    render(<AccentColorControl ariaLabel="アクセント色" value="teal" onValueChange={vi.fn()} />);

    expect(screen.getByRole("button", { name: "ティール" }).getAttribute("aria-pressed")).toBe(
      "true",
    );
    expect(screen.getByRole("button", { name: "赤" }).getAttribute("aria-pressed")).toBe("false");
    expect(
      screen.getByRole("button", { name: "カラースキームに合わせる" }).getAttribute("aria-pressed"),
    ).toBe("false");
  });

  it("色見本を押すとその色のIDで通知する", () => {
    const onValueChange = vi.fn();
    render(
      <AccentColorControl ariaLabel="アクセント色" value="default" onValueChange={onValueChange} />,
    );

    fireEvent.click(screen.getByRole("button", { name: "バイオレット" }));
    expect(onValueChange).toHaveBeenLastCalledWith("violet");

    fireEvent.click(screen.getByRole("button", { name: "カラースキームに合わせる" }));
    expect(onValueChange).toHaveBeenLastCalledWith("default");
  });
});
