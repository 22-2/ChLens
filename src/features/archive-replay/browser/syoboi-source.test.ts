import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const httpFetch = vi.hoisted(() => vi.fn());
vi.mock("src/app/platform", () => ({ platform: { http: { fetch: httpFetch } } }));

import { recordRateLimit, resetRateLimitsForTest } from "src/app/platform/rate-limit";

import { createRequestPacer } from "./request-pacer";
import { fetchSyoboiBroadcasts, searchSyoboiWorks } from "./syoboi-source";

const options = { pacer: createRequestPacer(0) };
const respond = (body: string, status = 200) => httpFetch.mockResolvedValue({ status, body });
const item = (fields: Record<string, string>) =>
  `<ProgItem>${Object.entries({
    StTime: "2026-10-02 23:00:00",
    EdTime: "2026-10-02 23:30:00",
    Flag: "0",
    Deleted: "0",
    ChID: "3",
    ...fields,
  })
    .map(([name, value]) => `<${name}>${value}</${name}>`)
    .join("")}</ProgItem>`;
const wrap = (items: string, code = "200", message = "") =>
  `<?xml version="1.0"?><ProgLookupResponse><ProgItems>${items}</ProgItems><Result><Code>${code}</Code><Message>${message}</Message></Result></ProgLookupResponse>`;

describe("番組データの取得", () => {
  beforeEach(() => {
    httpFetch.mockReset();
    resetRateLimitsForTest();
  });

  it("作品を検索し、関連番組と本放送のある作品を区別する", async () => {
    respond(
      JSON.stringify({
        Titles: {
          "1": { TID: "1", Title: "架空アニメ", ShortTitle: "", Cat: "10" },
          "2": { TID: "2", Title: "架空アニメ・ナビ", ShortTitle: "架空ナビ", Cat: "5" },
        },
      }),
    );
    await expect(searchSyoboiWorks("架空 アニメ", options)).resolves.toEqual([
      { id: "1", title: "架空アニメ", shortTitle: "", isSeries: true },
      { id: "2", title: "架空アニメ・ナビ", shortTitle: "架空ナビ", isSeries: false },
    ]);
    expect(new URL(httpFetch.mock.calls[0][0] as string).searchParams.get("Search")).toBe(
      "架空 アニメ",
    );
  });

  it("一致する作品・放送がなければ空を返す", async () => {
    respond('{"Titles":null}');
    await expect(searchSyoboiWorks("架空", options)).resolves.toEqual([]);
    respond(wrap("", "404", "該当なし"));
    await expect(fetchSyoboiBroadcasts("1", 99, options)).resolves.toEqual([]);
  });

  it("放送時刻を日本時間として読み、削除された放送を除き、再放送を見分ける", async () => {
    respond(wrap(item({}) + item({ Deleted: "1" }) + item({ Flag: "9", ChID: "19" })));
    const startAt = Date.parse("2026-10-02T14:00:00Z");
    const endAt = Date.parse("2026-10-02T14:30:00Z");
    await expect(fetchSyoboiBroadcasts("1", 5, options)).resolves.toEqual([
      { channelId: 3, startAt, endAt, isRerun: false },
      { channelId: 19, startAt, endAt, isRerun: true },
    ]);
    const { searchParams } = new URL(httpFetch.mock.calls[0][0] as string);
    expect([searchParams.get("TID"), searchParams.get("Count")]).toEqual(["1", "5"]);
  });

  it("HTTPの失敗、応答の中の失敗、形式の違いを失敗として伝える", async () => {
    respond("", 500);
    await expect(searchSyoboiWorks("架空", options)).rejects.toThrow("HTTP 500");
    respond("{}");
    await expect(searchSyoboiWorks("架空", options)).rejects.toThrow("形式");
    respond(wrap("", "400", "架空の理由"));
    await expect(fetchSyoboiBroadcasts("1", 1, options)).rejects.toThrow("架空の理由");
    respond("Bad Request");
    await expect(fetchSyoboiBroadcasts("1", 1, options)).rejects.toThrow("形式");
    respond(wrap(item({ StTime: "不明" })));
    await expect(fetchSyoboiBroadcasts("1", 1, options)).rejects.toThrow("放送時刻");
  });

  it("アクセス制限中は通信しない", async () => {
    recordRateLimit("https://cal.syoboi.jp/", { status: 429, headers: {} });
    await expect(searchSyoboiWorks("架空", options)).rejects.toThrow("アクセス制限中");
    expect(httpFetch).not.toHaveBeenCalled();
  });
});
