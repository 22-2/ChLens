import { describe, expect, it } from "vite-plus/test";

import { detectBroadcastStation } from "./broadcast-station";

describe("スレタイからの局の判定", () => {
  it("地上波・BS・CSの局名を判定する", () => {
    expect(detectBroadcastStation("架空アニメ 4話 ★2 [MX]")).toBe("MX");
    expect(detectBroadcastStation("架空アニメ ＴＯＫＹＯ ＭＸ")).toBe("MX");
    expect(detectBroadcastStation("架空アニメ ★1 BS11")).toBe("BS11");
    expect(detectBroadcastStation("架空アニメ BS-11")).toBe("BS11");
    expect(detectBroadcastStation("架空アニメ フジテレビ")).toBe("CX");
    expect(detectBroadcastStation("架空アニメ AT-X")).toBe("AT-X");
  });

  it("BS局名に含まれる地上波の局名を取り違えない", () => {
    expect(detectBroadcastStation("架空アニメ BS-TBS")).toBe("BS-TBS");
    expect(detectBroadcastStation("架空アニメ BS日テレ")).toBe("BS日テレ");
    expect(detectBroadcastStation("架空アニメ NHK BS")).toBe("NHK BS");
    expect(detectBroadcastStation("架空アニメ TBS")).toBe("TBS");
  });

  it("英単語の一部や局名のないスレタイでは判定しない", () => {
    expect(detectBroadcastStation("MAXIMUM 実況")).toBeUndefined();
    expect(detectBroadcastStation("架空アニメ ★3")).toBeUndefined();
  });
});
