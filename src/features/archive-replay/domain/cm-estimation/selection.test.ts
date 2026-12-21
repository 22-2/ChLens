import { describe, expect, it } from "vite-plus/test";

import type { CmCandidate } from "./segment-candidates";
import { selectCmCandidates } from "./selection";

function candidate(startSeconds: number, endSeconds: number, score: number): CmCandidate {
  return {
    startSeconds,
    endSeconds,
    score,
    hasStart: true,
    hasEnd: true,
    crossesGap: false,
    startKinds: [],
    insideKinds: [],
    endKinds: [],
    counterKinds: [],
    origin: "forward",
  };
}

const span = (items: readonly CmCandidate[]) =>
  items.map((item) => [item.startSeconds, item.endSeconds]);

describe("CM候補の選択", () => {
  it("未承認の編集区間と競合する候補を選択前に除き、編集分を合計に加えない", () => {
    const input = {
      candidates: [candidate(20, 80, 3), candidate(40, 75, 2), candidate(40, 55, 1.9)],
      edited: [{ startSeconds: 10, endSeconds: 35 }],
    };
    expect(span(selectCmCandidates(input))).toEqual([[40, 75]]);
    expect(
      span(
        selectCmCandidates({
          ...input,
          constraints: [
            {
              fromSeconds: 0,
              toSeconds: 90,
              totalCmSeconds: 35,
              toleranceSeconds: 0,
              source: "sync-anchors",
            },
          ],
        }),
      ),
    ).toEqual([[40, 75]]);
  });

  it("重ならない組み合わせのうち得点の合計が最大のものを選ぶ", () => {
    const selected = selectCmCandidates({
      candidates: [candidate(0, 60, 2), candidate(30, 120, 2.5), candidate(70, 120, 1.5)],
    });
    expect(span(selected)).toEqual([
      [0, 60],
      [70, 120],
    ]);
  });

  it("区間ごとの減点を下回る候補は選ばず、候補ゼロも許す", () => {
    expect(selectCmCandidates({ candidates: [candidate(0, 60, 0.4)] })).toEqual([]);
  });

  it("同期点の合計がわかる範囲では、合計に近い組み合わせを優先する", () => {
    const candidates = [candidate(100, 160, 2), candidate(100, 220, 1.8)];
    expect(span(selectCmCandidates({ candidates }))).toEqual([[100, 160]]);
    const constrained = selectCmCandidates({
      candidates,
      constraints: [
        {
          fromSeconds: 0,
          toSeconds: 600,
          totalCmSeconds: 120,
          toleranceSeconds: 5,
          source: "sync-anchors",
        },
      ],
    });
    expect(span(constrained)).toEqual([[100, 220]]);
  });

  it("固定した区間の秒数も合計に含める", () => {
    const constrained = selectCmCandidates({
      candidates: [candidate(300, 360, 2), candidate(300, 420, 1.8)],
      locked: [{ startSeconds: 100, endSeconds: 160 }],
      constraints: [
        {
          fromSeconds: 0,
          toSeconds: 600,
          totalCmSeconds: 120,
          toleranceSeconds: 5,
          source: "sync-anchors",
        },
      ],
    });
    expect(span(constrained)).toEqual([[300, 360]]);
  });

  it("取得範囲外に流れたCMの分まで、見えている範囲で合計を埋めようとしない", () => {
    const input = {
      candidates: [candidate(300, 360, 2), candidate(300, 520, 1.5)],
      constraints: [
        {
          fromSeconds: 0,
          toSeconds: 600,
          totalCmSeconds: 240,
          toleranceSeconds: 30,
          source: "stream-length" as const,
        },
      ],
    };
    // 全体が見えていれば、合計に近い長い候補を選ぶ。
    expect(span(selectCmCandidates(input))).toEqual([[300, 520]]);
    // 冒頭の200秒が見えていなければ、不足の180秒はそこで流れた可能性がある。
    const unobserved = [{ startSeconds: 0, endSeconds: 200 }];
    expect(span(selectCmCandidates({ ...input, unobserved }))).toEqual([[300, 360]]);
    // 承認済みの区間で埋まった範囲には、別のCMが流れた余地を見込まない。
    expect(
      span(
        selectCmCandidates({ ...input, unobserved, locked: [{ startSeconds: 0, endSeconds: 60 }] }),
      ),
    ).toEqual([[300, 360]]);
    expect(
      span(
        selectCmCandidates({
          ...input,
          candidates: [candidate(300, 360, 2), candidate(300, 480, 1.5)],
          unobserved: [{ startSeconds: 0, endSeconds: 60 }],
          locked: [{ startSeconds: 0, endSeconds: 60 }],
        }),
      ),
    ).toEqual([[300, 480]]);
  });

  it("制約範囲内で選んだ区間と重なる候補との競合で、範囲外の有効な候補を失わない", () => {
    const selected = selectCmCandidates({
      candidates: [candidate(30, 90, 2), candidate(80, 140, 3), candidate(105, 135, 2)],
      constraints: [
        {
          fromSeconds: 0,
          toSeconds: 100,
          totalCmSeconds: 60,
          toleranceSeconds: 5,
          source: "sync-anchors",
        },
      ],
    });
    expect(span(selected)).toEqual([
      [30, 90],
      [105, 135],
    ]);
  });

  it("重なった承認済みの区間を合計に二重に数えない", () => {
    const constraint = {
      fromSeconds: 0,
      toSeconds: 600,
      totalCmSeconds: 140,
      toleranceSeconds: 5,
      source: "sync-anchors" as const,
    };
    const selected = selectCmCandidates({
      candidates: [candidate(300, 360, 1)],
      locked: [
        { startSeconds: 0, endSeconds: 80 },
        { startSeconds: 1, endSeconds: 79 },
      ],
      constraints: [constraint],
    });
    // 承認済みは実際には80秒なので、60秒の候補を足すと合計140秒に合う。
    expect(span(selected)).toEqual([[300, 360]]);
  });
});
