// @vitest-environment node
import { createNG, type NGDeps } from "src/core/ng/NG";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const configStore = new Map<string, string>();

// 依存は登録済みのサービスに頼らず、テスト用の値を create 関数へ直接渡す。
const deps = {
  config: {
    get: (key: string) => configStore.get(key) ?? null,
    set: (key: string, value: string) => {
      configStore.set(key, value);
      return Promise.resolve();
    },
  },
  notice: { ngRuleRegexInvalid: vi.fn(), bbsMenuFetchFailed: vi.fn() },
  message: { send: vi.fn() },
} as unknown as NGDeps;

describe("NG Rule service", () => {
  beforeEach(() => configStore.clear());

  it("loads only the block DSL and applies title/body rules", async () => {
    configStore.set(
      "ngwords",
      `highlight:
  color blue
  label "注目"
  sites "bbs.eddibb.cc"
  when title contains "注目"

hide:
  when body regex "(imgur\\\\.com/.+?){15}"`,
    );
    const { get, invalidateCache, isNGBoard, isNGThread } = createNG(deps);
    invalidateCache();

    expect(get()).toHaveLength(2);
    expect(isNGBoard("注目スレ", "https://bbs.eddibb.cc/test/1", 10)).toMatchObject({
      type: "HighlightTitle",
      params: { bgColor: "blue", label: "注目" },
    });
    expect(
      isNGThread(
        {
          num: 1,
          name: "name",
          mail: "",
          message: Array.from({ length: 15 }, () => "imgur.com/a").join(" "),
        },
        "title",
        "https://bbs.eddibb.cc/test/1",
      ),
    ).toMatchObject({
      type: "RegExpBody",
      ruleDescription: `hide:
  when body regex "(imgur\\\\.com/.+?){15}"`,
    });
  });

  it("rejects the removed function-style syntax", async () => {
    const { set } = createNG(deps);
    await expect(set("Body(value=荒らし)")).rejects.toThrow("新しいブロックDSL");
  });

  it("スレ一覧の折りたたみを完全非表示と区別する", async () => {
    const { apply, invalidateCache, isNGBoard } = createNG(deps);
    invalidateCache();
    apply(`collapse:
  when title contains "薄くする"

hide:
  when title contains "隠す"`);

    expect(isNGBoard("薄くするスレ", "https://example.com/board/", 1)).toMatchObject({
      action: "collapse",
    });
    expect(isNGBoard("隠すスレ", "https://example.com/board/", 1)).toMatchObject({
      action: "hide",
    });
  });

  it("タイトルとレス数の条件を組み合わせて板のハイライトを適用する", async () => {
    const { apply, invalidateCache, isNGBoard } = createNG(deps);
    invalidateCache();
    apply(`highlight:
  color red
  when title contains "注目"
  when res-count >= 100`);

    expect(isNGBoard("注目スレ", "https://example.com/board/", 99)).toBeNull();
    expect(isNGBoard("通常スレ", "https://example.com/board/", 100)).toBeNull();
    expect(isNGBoard("注目スレ", "https://example.com/board/", 100)).toMatchObject({
      type: "HighlightTitle",
      ruleDescription: `highlight:
  color red
  when title contains "注目"
  when res-count >= 100`,
    });
  });

  it("applies a stored DSL without writing it back", async () => {
    const { apply, get, invalidateCache } = createNG(deps);
    invalidateCache();
    apply('hide:\n  when body contains "保存済み"');

    expect(configStore.has("ngwords")).toBe(false);
    expect(get()).toEqual([
      expect.objectContaining({
        action: "hide",
        target: "body",
        matchers: [{ kind: "contains", value: "保存済み" }],
      }),
    ]);
  });

  it("matches anchor-count from the response body", async () => {
    const { apply, invalidateCache, isNGThread } = createNG(deps);
    invalidateCache();
    apply("hide:\n  when anchor-count >= 2");

    expect(
      isNGThread(
        {
          num: 2,
          name: "name",
          mail: "",
          message: "&gt;&gt;1 &gt;&gt;1,3",
        },
        "title",
        "https://bbs.eddibb.cc/test/1",
      ),
    ).toMatchObject({ type: "AnchorCount" });
  });

  it("表示方式名で書かれたルールを検証エラーにせずhideとして適用する", async () => {
    // 設定画面で目にする表示方式名を表示方式の設定と混同して動作欄へ書いても、
    // NG判定全体を止めないことを保証する。
    const { apply, get, invalidateCache, validate } = createNG(deps);
    invalidateCache();
    const source = 'hide:\n  when body contains "荒らし"';
    expect(() => validate(source)).not.toThrow();
    apply(source);
    expect(get()).toEqual([expect.objectContaining({ action: "hide", target: "body" })]);
  });
});

describe("数値文字参照を含むレス", () => {
  beforeEach(() => configStore.clear());

  it("Shift_JISのDATで数値文字参照になった絵文字も、絵文字を書いたルールで判定する", () => {
    configStore.set("ngwords", 'hide:\n  when body contains "ゲラゲラ🤪"');
    const { invalidateCache, isNGThread } = createNG(deps);
    invalidateCache();

    expect(
      isNGThread(
        { num: 43, name: "名無し", mail: "", message: "ゲラゲラ&#129322;無料で使わせて<br>くれる" },
        "title",
        "https://example.com/test/read.cgi/board/1/",
      ),
    ).toMatchObject({ type: "Body" });
  });

  it("名前付き文字参照は従来どおり書き換えずに判定する", () => {
    configStore.set("ngwords", 'hide:\n  when body contains "&gt;&gt;1"');
    const { invalidateCache, isNGThread } = createNG(deps);
    invalidateCache();

    expect(
      isNGThread(
        { num: 2, name: "名無し", mail: "", message: "&gt;&gt;1 見て" },
        "title",
        "https://example.com/test/read.cgi/board/1/",
      ),
    ).not.toBeNull();
  });
});

describe("類似画像NG", () => {
  beforeEach(() => configStore.clear());

  const url = "https://example.com/test/read.cgi/board/1/";
  const res = { num: 5, name: "名無し", mail: "", id: "abc", message: "画像" };

  it("類似画像NGのルールがあるかを返す", () => {
    const ng = createNG(deps);
    configStore.set("ngwords", 'hide:\n  when body contains "x"');
    ng.invalidateCache();
    expect(ng.hasImageRules()).toBe(false);
    configStore.set("ngwords", 'blur:\n  when image similar "0000000000000000"');
    ng.invalidateCache();
    expect(ng.hasImageRules()).toBe(true);
  });

  it("画像のハッシュで判定し、隠す判定とは混ざらない", () => {
    configStore.set(
      "ngwords",
      [
        "blur:",
        '  label "類似画像"',
        '  unless id contains "許可"',
        '  when image similar "0000000000000000"',
        "",
        "hide:",
        '  when body contains "画像"',
      ].join("\n"),
    );
    const ng = createNG(deps);
    ng.invalidateCache();

    expect(ng.isSimilarImageNG(res, "スレ", url, ["00000000000001ff"])).toMatchObject({
      type: "SimilarImage",
      action: "blur",
      params: { label: "類似画像" },
    });
    expect(ng.isSimilarImageNG(res, "スレ", url, ["00000000000003ff"])).toBeNull();
    expect(
      ng.isSimilarImageNG({ ...res, id: "許可ID" }, "スレ", url, ["0000000000000000"]),
    ).toBeNull();
    // blurのルールが先にあっても、隠す判定はhideを返す。
    expect(ng.isNGThread(res, "スレ", url)).toMatchObject({ action: "hide" });
  });

  it("画像の条件を持つhide・collapseは、隠す判定ではなく類似画像の判定（hide・collapse）で返す", () => {
    configStore.set(
      "ngwords",
      [
        'hide:\n  when image similar "0000000000000000"',
        'collapse:\n  when image similar "0000000000000000"',
      ].join("\n\n"),
    );
    const ng = createNG(deps);
    ng.invalidateCache();

    expect(ng.hasImageRules()).toBe(true);
    expect(ng.isNGThread(res, "スレ", url)).toBeNull();
    expect(ng.isSimilarImageNG(res, "スレ", url, ["0000000000000000"])).toBeNull();
    expect(ng.isSimilarImageResponseNG(res, "スレ", url, ["00000000000001ff"])).toMatchObject({
      type: "SimilarImage",
      action: "hide",
      ruleIndex: 0,
    });
    expect(ng.isSimilarImageResponseNG(res, "スレ", url, ["00000000000003ff"])).toBeNull();
  });

  it("文字列による隠す・折りたたむの結果に、設定の位置を持たせる", () => {
    configStore.set(
      "ngwords",
      'collapse:\n  when title contains "x"\n\nhide:\n  when body contains "画像"',
    );
    const ng = createNG(deps);
    ng.invalidateCache();

    expect(ng.isNGThread(res, "スレ", url)).toMatchObject({ action: "hide", ruleIndex: 1 });
  });
});

describe("類似画像NGの登録済みハッシュ", () => {
  beforeEach(() => configStore.clear());

  it("同じハッシュが登録済みかを返す", () => {
    configStore.set(
      "ngwords",
      'blur:\n  when image similar:\n    "0000000000000000"\n    "0f0f0f0f0f0f0f0f"',
    );
    const ng = createNG(deps);
    ng.invalidateCache();
    expect(ng.hasImageHash("0f0f0f0f0f0f0f0f")).toBe(true);
    expect(ng.hasImageHash("ffffffffffffffff")).toBe(false);
  });
});
