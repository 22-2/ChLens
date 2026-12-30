import { describe, expect, it } from "vite-plus/test";

import {
  anonymizeCmPostFeatures,
  classifyCmCues,
  extractCmPostFeatures,
  toPhraseKey,
} from "./post-features";

describe("CMの発言分類", () => {
  it("長さの単位や英単語の一部をCMと誤認しない", () => {
    expect(classifyCmCues("身長180cm")).toEqual([]);
    expect(classifyCmCues("180 cmはある")).toEqual([]);
    expect(classifyCmCues("acme社")).toEqual([]);
    expect(classifyCmCues("https://example.com/cm/1")).toEqual([]);
  });

  it("語尾の「きた」を再開の反応に数えない", () => {
    expect(classifyCmCues("飽きた")).toEqual([]);
    expect(classifyCmCues("生きた心地がしない")).toEqual([]);
    expect(classifyCmCues("きたあああ")).toEqual(["resume"]);
  });

  it("CMきたは復帰ではなくCM入りとして扱う", () => {
    expect(classifyCmCues("CMきた")).toEqual(["cm"]);
  });

  it("CMの入り・中・明けを向きごとに分ける", () => {
    expect(classifyCmCues("CM入った")).toEqual(["cm"]);
    expect(classifyCmCues("CM長い")).toEqual(["during"]);
    expect(classifyCmCues("CM爆速")).toEqual(["return"]);
    expect(classifyCmCues("CMの後にこれ？")).toEqual(["return"]);
  });

  it("不在・疑問・比喩をCMの開始根拠にしない", () => {
    expect(classifyCmCues("CM入れないで")).toEqual(["absent"]);
    expect(classifyCmCues("あれCMは？")).toEqual(["absent"]);
    expect(classifyCmCues("普段はここでCMなのに")).toEqual(["absent"]);
    expect(classifyCmCues("柔軟剤のCMみたい")).toEqual(["figurative"]);
  });

  it("CMの内容や予定への言及を、CM入りと分ける", () => {
    expect(classifyCmCues("CMで聞いたセリフ多いな")).toEqual(["mention"]);
    expect(classifyCmCues("CMの間に着替えといてくれ")).toEqual(["mention"]);
    expect(classifyCmCues("CMあったのにまだ着替えてる")).toEqual(["mention"]);
    expect(classifyCmCues("CM要素")).toEqual(["mention"]);
    expect(classifyCmCues("そのままCM入りそう")).toEqual(["mention"]);
    // CM中の行動を書いただけの発言は、CMに入った手がかりとして残す。
    expect(classifyCmCues("CMの間にトイレ")).toEqual(["cm"]);
  });

  it("「CM開け」をCM明けの表記揺れとして、CM入りと分ける", () => {
    expect(classifyCmCues("CM開けてもまだ踊る気か")).toEqual(["reopen"]);
    expect(classifyCmCues("CM空けた")).toEqual(["reopen"]);
  });

  it("OP・EDへの反応を楽曲として分類し、英単語の一部は拾わない", () => {
    expect(classifyCmCues("OPすき")).toEqual(["music", "opening"]);
    expect(classifyCmCues("神ED")).toEqual(["music", "ending"]);
    expect(classifyCmCues("ここワイも踊ってる")).toEqual(["music"]);
    expect(classifyCmCues("speed落ちた")).toEqual([]);
  });

  it("アイキャッチ・後半の開始・パートへの感想を分ける", () => {
    expect(classifyCmCues("アイキャッチ")).toEqual(["eyecatch"]);
    expect(classifyCmCues("Bパート始まった")).toEqual(["part-start"]);
    expect(classifyCmCues("Ｂパートきた")).toEqual(["part-start"]);
    expect(classifyCmCues("後半スタート")).toEqual(["part-start"]);
    expect(classifyCmCues("Aパート長かった")).toEqual(["part"]);
    expect(classifyCmCues("Bパートきたら起こして")).toEqual(["part"]);
    expect(classifyCmCues("Bパート始まったら教えて")).toEqual(["part"]);
  });

  it("「後半」を含むだけの感想を境界の根拠にしない", () => {
    expect(classifyCmCues("後半戦が楽しみ")).toEqual([]);
    expect(classifyCmCues("後半面白くなってきた")).toEqual([]);
  });
});

describe("類似発言のキー", () => {
  it("全角・記号・繰り返し・限定した表記揺れをそろえる", () => {
    expect(toPhraseKey("真ん中でくらせ！！")).toBe(toPhraseKey("真ん中で暮らせ"));
    expect(toPhraseKey("かわいいいいいい")).toBe(toPhraseKey("かわいいい"));
    expect(toPhraseKey("ＯＰすき")).toBe("opすき");
  });

  it("スレ移行の挨拶・引用・URLだけの投稿は集計から外す", () => {
    expect(toPhraseKey("次スレ")).toBeUndefined();
    expect(toPhraseKey(">>1乙")).toBeUndefined();
    expect(toPhraseKey(">>12 それな")).toBeUndefined();
    expect(toPhraseKey("https://example.com/a.png")).toBeUndefined();
  });
});

describe("投稿の特徴", () => {
  it("不明なIDを人数集計に使わない", () => {
    expect(extractCmPostFeatures(0, "本文", { authorId: "???" }).authorId).toBeUndefined();
    expect(extractCmPostFeatures(0, "本文", { authorId: "ID:abcd1234" }).authorId).toBe("abcd1234");
  });

  it("書き出しでは実際のID・本文由来のキー・取得元を放送回内の連番に置き換える", () => {
    const thread = "https://example.com/test/read.cgi/a/1/";
    const posts = anonymizeCmPostFeatures([
      extractCmPostFeatures(3, "OPすき", { authorId: "abcd1234", series: thread }),
      extractCmPostFeatures(4, "OPすき", { authorId: "efgh5678", series: thread }),
      extractCmPostFeatures(5, "CM入った", { authorId: "abcd1234", series: thread }),
    ]);
    expect(posts.map(({ authorId, phraseKey, series }) => [authorId, phraseKey, series])).toEqual([
      ["a0", "p0", "s0"],
      ["a1", "p0", "s0"],
      ["a0", "p1", "s0"],
    ]);
    expect(JSON.stringify(posts)).not.toMatch(/abcd1234|opすき|example\.com/);
  });
});
