import "@testing-library/jest-dom/vitest";

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vite-plus/test";

import { ArchiveReplayPositionLine, getReplayBoundaryIndex } from "./ArchiveReplayPositionLine";

afterEach(cleanup);

describe("過去実況の再生位置ライン", () => {
  const responses = [
    { num: 1, date: "2026/09/16 23:30:00" },
    { num: 3, date: "2026/09/16 23:30:10.500" },
    { num: 4, date: "2026/09/16 23:30:20" },
  ];
  it("開始前・レス間・末尾と巻き戻しをログ時刻で判定する", () => {
    const at = (time: string) => Date.parse(`2026-09-16T${time}+09:00`);
    expect(getReplayBoundaryIndex(responses, at("23:29:59"), 1)).toBe(0);
    expect(getReplayBoundaryIndex(responses, at("23:30:10"), 3)).toBe(1);
    expect(getReplayBoundaryIndex(responses, at("23:30:10.500"), 3)).toBe(2);
    expect(getReplayBoundaryIndex(responses, at("23:30:25"), 4)).toBe(3);
    expect(getReplayBoundaryIndex(responses, at("23:30:05"), 1)).toBe(1);
  });
  it("再生位置の時刻を日本時間で表示する", () => {
    render(<ArchiveReplayPositionLine playbackAt={Date.parse("2026-09-16T23:30:05+09:00")} />);
    expect(screen.getByRole("separator")).toHaveTextContent("再生位置 23:30:05");
  });
});
