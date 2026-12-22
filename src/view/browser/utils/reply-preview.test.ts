import type { IRes } from "src/service-container";
import { buildReplyPreview, stripLeadingReplyAnchor } from "src/view/browser/utils/reply-preview";
import { describe, expect, it } from "vite-plus/test";

const makeRes = (num: number, message: string, extra: Partial<IRes> = {}): IRes =>
  ({ num, name: "名無しさん", message, ...extra }) as IRes;

describe("返信先プレビューの生成", () => {
  it("最初のアンカーの返信先を本文で要約する", () => {
    const resMap = new Map([[1, makeRes(1, "在庫確認しようと思って<br>カートに入れた")]]);
    const preview = buildReplyPreview(makeRes(2, "&gt;&gt;1 それな"), resMap);
    expect(preview).toMatchObject({ num: 1, hasImage: false });
    expect(preview?.text).toBe("在庫確認しようと思って カートに入れた");
  });

  it("要約の先頭にある返信先自身のアンカーだけを省く", () => {
    const summarize = (message: string) =>
      buildReplyPreview(makeRes(3, "&gt;&gt;2"), new Map([[2, makeRes(2, message)]]))?.text;
    expect(summarize("&gt;&gt;1 それな")).toBe("それな");
    expect(summarize("&gt;&gt;1<br>&gt;&gt;1-3,5<br>それな")).toBe("それな");
    expect(summarize("それな &gt;&gt;1")).toBe("それな >>1");
    expect(summarize("&gt;&gt;1")).toBe(">>1");
  });

  it("返信先に画像URLがあるとき画像ありとして扱う", () => {
    const resMap = new Map([[1, makeRes(1, "https://example.com/a.jpg")]]);
    expect(buildReplyPreview(makeRes(2, "&gt;&gt;1"), resMap)?.hasImage).toBe(true);
  });

  it("複数アンカーや範囲指定ではプレビューを作らない", () => {
    const resMap = new Map([
      [1, makeRes(1, "本文")],
      [2, makeRes(2, "別の本文")],
    ]);
    for (const message of [
      "&gt;&gt;1<br>&gt;&gt;2 本文",
      ">>1 >>1 本文",
      ">>1,2 本文",
      ">>1-2 本文",
      ">>1-1 本文",
      ">>1-30 本文 >>2",
    ]) {
      expect(buildReplyPreview(makeRes(3, message), resMap), message).toBeNull();
    }
  });

  it("アンカーがない、返信先が存在しない、NG対象のときは作らない", () => {
    const resMap = new Map([[1, makeRes(1, "本文", { class: ["ng"] })]]);
    expect(buildReplyPreview(makeRes(2, "アンカーなし"), resMap)).toBeNull();
    expect(buildReplyPreview(makeRes(3, "&gt;&gt;9"), resMap)).toBeNull();
    expect(buildReplyPreview(makeRes(2, "&gt;&gt;1"), resMap)).toBeNull();
  });
});

describe("本文先頭の返信先アンカーの除去", () => {
  const anchor = (num: number) => `<a class="anchor">&gt;&gt;${num}</a>`;

  it("プレビューと同じレスだけを指す先頭のアンカー行を取り除く", () => {
    expect(stripLeadingReplyAnchor(`${anchor(1)}<br>それな`, 1)).toBe("それな");
    expect(stripLeadingReplyAnchor(`${anchor(1)} それな`, 1)).toBe("それな");
    expect(
      stripLeadingReplyAnchor(`<a class="anchor anchor--missing-target">&gt;&gt;1</a><br>ok`, 1),
    ).toBe("ok");
  });

  it("実際にデコードされるアンカーの形式でも取り除く", () => {
    const decoded = '<a role="link" tabindex="0" class="anchor " >&gt;&gt;1</a><br>それな';
    expect(stripLeadingReplyAnchor(decoded, 1)).toBe("それな");
  });

  it("別のレスや範囲指定のアンカー、本文の途中のアンカーは残す", () => {
    const other = `${anchor(2)}<br>それな`;
    expect(stripLeadingReplyAnchor(other, 1)).toBe(other);
    const range = `<a class="anchor">&gt;&gt;1-3</a><br>それな`;
    expect(stripLeadingReplyAnchor(range, 1)).toBe(range);
    const middle = `それな<br>${anchor(1)}`;
    expect(stripLeadingReplyAnchor(middle, 1)).toBe(middle);
  });

  it("取り除くと本文が空になるときは残す", () => {
    const onlyAnchor = `${anchor(1)}<br>`;
    expect(stripLeadingReplyAnchor(onlyAnchor, 1)).toBe(onlyAnchor);
  });
});
