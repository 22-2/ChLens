import { describe, expect, it } from "vite-plus/test";

import {
  pickWork,
  type ProgramBroadcast,
  type ProgramWork,
  toBroadcastSlots,
} from "./broadcast-schedule";

const work = (id: string, title: string, isSeries = true, shortTitle = ""): ProgramWork => ({
  id,
  title,
  shortTitle,
  isSeries,
});

describe("作品の選択", () => {
  const first = work("1", "架空アニメ");
  const second = work("2", "架空アニメ(第2期)", true, "架空アニメ(2)");
  const special = work("3", "架空アニメ・ナビ", false);

  it("名前が一致する作品を、2期や関連番組より優先する", () => {
    expect(pickWork([special, second, first], "架空アニメ")).toEqual({ work: first });
    expect(pickWork([first, second], "架空アニメ（２）")).toEqual({ work: second });
  });

  it("略した名前でも、本放送のある作品が1つなら選ぶ", () => {
    expect(pickWork([special, first], "架空")).toEqual({ work: first });
  });

  it("決められないときは候補を返す", () => {
    expect(pickWork([special, first, second], "架空")).toEqual({ candidates: [first, second] });
    expect(pickWork([], "架空")).toEqual({ candidates: [] });
  });
});

describe("放送枠の整理", () => {
  const at = (time: string) => Date.parse(`2026-10-02T${time}:00+09:00`);
  const broadcast = (
    channelId: number,
    start: string,
    end: string,
    isRerun = false,
  ): ProgramBroadcast => ({ channelId, startAt: at(start), endAt: at(end), isRerun });

  it("同時放送をまとめ、早い順に並べる", () => {
    expect(
      toBroadcastSlots([
        broadcast(20, "22:00", "22:30"),
        broadcast(128, "01:00", "01:30"),
        broadcast(19, "01:00", "01:30"),
      ]),
    ).toEqual([
      { startAt: at("01:00"), endAt: at("01:30"), channelIds: ["jk9", "jk211"] },
      { startAt: at("22:00"), endAt: at("22:30"), channelIds: ["jk333"] },
    ]);
  });

  it("再放送と、ニコニコ実況がない局だけの放送を除く", () => {
    expect(
      toBroadcastSlots([broadcast(19, "02:00", "02:30", true), broadcast(9999, "03:00", "03:30")]),
    ).toEqual([]);
  });
});
