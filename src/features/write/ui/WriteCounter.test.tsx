import "@testing-library/jest-dom/vitest";

import { render, screen, waitFor } from "@testing-library/react";
import { countWriteBytes, WriteCounter } from "src/features/write/ui/WriteCounter";
import { container } from "src/service-container";
import { expect, it, vi } from "vite-plus/test";

it("本文のバイト数は文字コードとフォーム送信時の改行・文字参照に合わせる", () => {
  expect(countWriteBytes("あ\n😀", "Shift_JIS")).toBe(13);
  expect(countWriteBytes("あ\n😀", "UTF-8")).toBe(9);
});

it("板の上限と本文・行数・最長行を表示する", async () => {
  const getter = vi.spyOn(container, "boardResponseLimit", "get").mockReturnValue({
    get: vi.fn(async () => null),
    getWriteLimits: vi.fn(async () => ({
      messageBytes: 20,
      lines: 3,
      lineLength: 4,
      lineUnit: "characters" as const,
    })),
  });
  try {
    const view = render(
      <WriteCounter
        threadUrl="https://example.com/test/read.cgi/board/123/"
        message={"あ\nabcde"}
      />,
    );
    await waitFor(() => expect(screen.getByText(/残り11バイト/)).toBeInTheDocument());
    expect(screen.getByText(/残り1行/)).toBeInTheDocument();
    expect(screen.getByText(/超過1文字/)).toBeInTheDocument();
    view.unmount();
  } finally {
    getter.mockRestore();
  }
});
