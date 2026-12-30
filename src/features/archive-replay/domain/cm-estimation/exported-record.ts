import type { CmPhraseKnowledge } from "./bin-evidence";
import type { CmTimeRange } from "./coverage";
import { anonymizeCmPostFeatures } from "./post-features";
import type { CmPostFeatures, CmTotalConstraint } from "./types";

/**
 * 書き出しに添える辞書。文は投稿と同じ連番で表す。
 * previous は対象回より前の回だけ、others は対象回を除くすべての確認済みの回から作ったもの。
 */
export interface CmExportedDictionary {
  scope: "previous" | "others";
  episodeCount: number;
  adPhrases: readonly string[];
  adOpenings: readonly (readonly [phraseKey: string, delaySeconds: number])[];
  programPhrases: readonly string[];
}

/** 「CM記録を書き出す」のファイル。 */
export interface CmExportedRecord {
  /**
   * 版4: OPとEDのどちらへの反応か、CMの内容への言及と「CM開け」を分けて残す。
   * 版3以前の記録からは復元できないため、OPの終わりとEDの始まりは根拠にならない。
   * 版3: アイキャッチ・後半の開始・パートへの感想を分けて残す。
   * 版2の part からは発言の種類を復元できないため、推定では弱い根拠として扱う。
   * dictionaries は後から足した任意の項目で、読む側が無視しても元の意味は変わらない。
   */
  version: number;
  durationSeconds: number;
  posts: readonly CmPostFeatures[];
  segments?: readonly CmTimeRange[];
  constraints?: readonly CmTotalConstraint[];
  dictionaries?: readonly CmExportedDictionary[];
}

export interface CmExportSource {
  durationSeconds: number;
  posts: readonly CmPostFeatures[];
  segments: readonly CmTimeRange[];
  constraints: readonly CmTotalConstraint[];
  dictionaries: readonly {
    scope: CmExportedDictionary["scope"];
    episodeCount: number;
    knowledge?: CmPhraseKnowledge;
  }[];
}

/**
 * 本文・実際のID・URL・作品名を含めずに、画面と同じ推定を再現できる記録を作る。
 * 辞書の文は、この回の投稿と同じ連番へ置き換える。この回に出ない文は推定に影響せず、
 * 残すと別の回の本文が漏れるため省く。
 */
export function createCmExportedRecord(source: CmExportSource): CmExportedRecord {
  const posts = anonymizeCmPostFeatures(source.posts);
  const indexes = new Map<string, string>();
  source.posts.forEach(({ phraseKey }, index) => {
    const anonymized = posts[index].phraseKey;
    if (phraseKey && anonymized) indexes.set(phraseKey, anonymized);
  });
  const toIndexes = (phrases: Iterable<string>) =>
    [...phrases].flatMap((phrase) => indexes.get(phrase) ?? []);
  return {
    version: 4,
    durationSeconds: source.durationSeconds,
    posts,
    segments: source.segments.map(({ startSeconds, endSeconds }) => ({ startSeconds, endSeconds })),
    constraints: source.constraints,
    dictionaries: source.dictionaries.flatMap(({ scope, episodeCount, knowledge }) =>
      knowledge
        ? {
            scope,
            episodeCount,
            adPhrases: toIndexes(knowledge.adPhrases),
            adOpenings: [...knowledge.adOpenings].flatMap(([phrase, delay]) => {
              const index = indexes.get(phrase);
              return index ? [[index, delay] as const] : [];
            }),
            programPhrases: toIndexes(knowledge.programPhrases),
          }
        : [],
    ),
  };
}

export function toKnowledge(dictionary: CmExportedDictionary): CmPhraseKnowledge {
  return {
    adPhrases: new Set(dictionary.adPhrases),
    adOpenings: new Map(dictionary.adOpenings),
    programPhrases: new Set(dictionary.programPhrases),
  };
}
