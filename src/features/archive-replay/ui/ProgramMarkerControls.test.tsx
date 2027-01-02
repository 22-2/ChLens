import "@testing-library/jest-dom/vitest";

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const loadLog = vi.hoisted(() => vi.fn());
vi.mock("../browser/jikkyo-marker-source", () => ({ loadJikkyoMarkerLog: loadLog }));

import { useProgramMarkers } from "../browser/use-program-markers";
import type { ArchiveReplayTimeline } from "../domain/archive-replay";
import { ProgramMarkerControls } from "./ProgramMarkerControls";
import { ReplayMarkerTrack } from "./ReplaySeekTrack";

const createTimeline = (startAt: number): ArchiveReplayTimeline => ({
  startAt,
  endAt: startAt + 1_800_000,
  durationSeconds: 1_800,
  comments: [],
  skipped: [],
});
const first = createTimeline(Date.parse("2026-10-02T23:00:00+09:00"));
const second = createTimeline(Date.parse("2026-10-09T23:00:00+09:00"));
const TITLES = ["【CX】架空アニメ"];
const onMove = vi.fn();

function Harness({ timeline }: { timeline: ArchiveReplayTimeline }) {
  return <ProgramMarkerControls controller={useProgramMarkers(timeline, TITLES)} onMove={onMove} />;
}

const findButton = () => screen.getByRole("button", { name: "CM明けの目印を探す" });
const partLog = {
  commentCount: 100,
  posts: [0, 1].map((person) => ({ symbol: "B", at: first.startAt + 770_000 + person, person })),
};

describe("ニコニコ実況の目印の操作", () => {
  beforeEach(() => {
    loadLog.mockReset();
    onMove.mockReset();
  });
  afterEach(cleanup);

  it("スレ名から局を選んでおき、押すまで通信せず、目印の2秒前へ移動する", async () => {
    loadLog.mockResolvedValue(partLog);
    render(<Harness timeline={first} />);
    expect(screen.getByRole("combobox", { name: "放送局（ニコニコ実況）" })).toHaveValue("jk8");
    expect(loadLog).not.toHaveBeenCalled();
    fireEvent.click(findButton());
    fireEvent.click(await screen.findByRole("button", { name: "Bパートへ 12:50" }));
    expect(loadLog).toHaveBeenCalledWith("jk8", first.startAt, first.endAt);
    expect(onMove).toHaveBeenCalledWith(768);
  });

  it("局を変えたとき、別のログを読み込んだときは、前の目印を消す", async () => {
    loadLog.mockResolvedValue(partLog);
    const { rerender } = render(<Harness timeline={first} />);
    fireEvent.click(findButton());
    await screen.findByRole("button", { name: /Bパートへ/ });
    rerender(<Harness timeline={second} />);
    expect(screen.queryByRole("button", { name: /Bパートへ/ })).toBeNull();
    rerender(<Harness timeline={first} />);
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "jk9" } });
    expect(screen.queryByRole("button", { name: /Bパートへ/ })).toBeNull();
  });

  it("目印がない場合とコメントがない場合を分けて示し、失敗の理由を出す", async () => {
    loadLog.mockResolvedValueOnce({ commentCount: 12, posts: [] });
    render(<Harness timeline={first} />);
    fireEvent.click(findButton());
    // 読み込み中のボタンもstatusを持つため、役割ではなく文で待つ。
    expect(await screen.findByText(/コメント12件に/)).toBeVisible();
    loadLog.mockResolvedValueOnce({ commentCount: 0, posts: [] });
    fireEvent.click(findButton());
    expect(await screen.findByText(/コメントがありません/)).toBeVisible();
    loadLog.mockRejectedValueOnce(new Error("架空の失敗"));
    fireEvent.click(findButton());
    expect(await screen.findByRole("alert")).toHaveTextContent("架空の失敗");
  });

  it("シークバーの同じ時刻の位置に記号を並べる", () => {
    render(
      <ReplayMarkerTrack
        durationSeconds={1_800}
        markers={[{ symbol: "B", at: 0, people: 2, seconds: 450 }]}
      />,
    );
    expect(screen.getByText("B")).toHaveStyle({ left: "25%" });
  });
});
