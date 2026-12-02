import { parseSikiLogDocument } from "src/view/browser/utils/siki-log";
import { describe, expect, it } from "vite-plus/test";

function parseAllowingUnknown(value: unknown) {
  return parseSikiLogDocument(value, "ログ", { allowUnknownLocation: true });
}

describe("Sikiログ", () => {
  it("スレッドJSONから本文と表示用メタデータを抽出する", () => {
    const parsed = parseSikiLogDocument({
      location: "https://egg.5ch.io/test/read.cgi/software/123/",
      thread_array: [
        {
          body: '<anchor class="res-anc" data-anc="0">&gt;&gt;1</anchor><br>本文',
          id: "abc123",
          mail: "sage",
          mname: '<span style="color:var(--color-siki-accent3);">名前</span>',
          num: 1,
          timestamp: Date.UTC(2022, 6, 23, 12, 34, 56),
        },
        { an: 1, vflag: 0 },
      ],
      title: "読み込んだスレッド",
    });

    expect(parsed).toMatchObject({
      title: "読み込んだスレッド",
      threadUrl: "https://egg.5ch.io/test/read.cgi/software/123/",
    });
    expect(parsed.responses).toEqual([
      {
        date: "2022/07/23(土) 21:34:56",
        id: "abc123",
        mail: "sage",
        message: "&gt;&gt;1<br>本文",
        name: "名前",
        num: 1,
        other: "2022/07/23(土) 21:34:56",
      },
    ]);
  });

  it("本文未取得のページング要素を無視し、レス番号を保持する", () => {
    const parsed = parseSikiLogDocument({
      location: "https://example.com/test/read.cgi/board/100/",
      thread_array: [{ body: "一", num: 7000 }, { an: 1 }, { body: "三", num: 7002 }],
    });

    expect(parsed.responses.map(({ num, message }) => ({ num, message }))).toEqual([
      { num: 7000, message: "一" },
      { num: 7002, message: "三" },
    ]);
  });

  it("locationまたは本文がないJSONを拒否する", () => {
    expect(() => parseSikiLogDocument({ thread_array: [{ body: "本文" }] })).toThrow(
      "locationがありません",
    );
    expect(() =>
      parseSikiLogDocument({
        location: "https://example.com/test/read.cgi/board/100/",
        thread_array: [{ an: 0 }],
      }),
    ).toThrow("表示できる本文がありません");
  });

  it("取得時刻（fetchtime）を取り込み時刻の候補として返す", () => {
    const parsed = parseSikiLogDocument({
      location: "https://example.com/test/read.cgi/board/100/",
      fetchtime: 1_772_994_993_901,
      thread_array: [{ body: "本文", num: 1 }],
    });

    expect(parsed.fetchedAt).toBe(1_772_994_993_901);
  });

  describe("アプリが対応していない掲示板のlocation", () => {
    const unknownSiteLog = {
      location: "https://bbs.example.com/board/5358957/",
      title: "対応外の掲示板のスレ",
      thread_array: [{ body: "本文", num: 1 }],
    };

    it("既定では拒否する", () => {
      expect(() => parseSikiLogDocument(unknownSiteLog)).toThrow("スレッドURLを判定できません");
    });

    it("許可すると、locationをスレッドURLに、親のパスを板URLにして読む", () => {
      const parsed = parseSikiLogDocument(unknownSiteLog, "ログ", {
        allowUnknownLocation: true,
      });

      expect(parsed).toMatchObject({
        title: "対応外の掲示板のスレ",
        threadUrl: "https://bbs.example.com/board/5358957/",
        boardUrl: "https://bbs.example.com/board/",
      });
    });

    it("ふたばのように /res/ の下にスレがある形は、resを除いた板URLにする", () => {
      const parsed = parseAllowingUnknown({
        ...unknownSiteLog,
        location: "https://bbs.example.com/b/res/1166176386.htm",
      });

      expect(parsed.boardUrl).toBe("https://bbs.example.com/b/");
    });

    it("許可してもURLとして読めないlocationは拒否する", () => {
      expect(() => parseAllowingUnknown({ ...unknownSiteLog, location: "ファイルの場所" })).toThrow(
        "スレッドURLを判定できません",
      );
    });
  });
});
