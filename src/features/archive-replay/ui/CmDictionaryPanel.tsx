import { useId } from "react";
import { Button } from "src/view/browser/ui/Button";

import type { CmDictionaryController } from "../browser/use-cm-dictionary";
import type { CmTimeRange } from "../domain/cm-estimation/coverage";
import { DEFAULT_CM_PHRASE_KNOWLEDGE_PARAMS } from "../domain/cm-estimation/phrase-profile";
import {
  type CmEstimationMethod,
  type CmSegment,
  DEFAULT_CM_ESTIMATION_PARAMS,
} from "../domain/cm-estimation/types";
import { isCmProposalCandidate } from "../domain/cm-proposal";
import { formatReplayDate } from "./archive-replay-window-helpers";

interface Props {
  dictionary: CmDictionaryController;
  segments: readonly CmSegment[];
  method: CmEstimationMethod;
}

/** 確認済みの回を記録し、同じ作品の別の回の推定に使う辞書の状態を示す。 */
export function CmDictionaryPanel({ dictionary, segments, method }: Props) {
  const seriesListId = useId();
  const { episodes, recorded, seriesName } = dictionary;
  const approved = segments.filter((segment) => segment.status === "approved");
  const proposalCount = segments.filter((segment) =>
    isCmProposalCandidate(segment, DEFAULT_CM_ESTIMATION_PARAMS.proposalMinConfidence),
  ).length;
  const inUse = method === "evidence" && countPhrases(dictionary) > 0;
  const seriesNames = [...new Set(episodes.map((episode) => episode.seriesName))];
  return (
    <details className="archive-replay-window__cm-dictionary">
      <summary>
        作品の辞書（{inUse ? `確認済み${dictionary.dictionary.episodeCount}回を使用中` : "未使用"}）
      </summary>
      <p>
        CMの位置を確かめた回を記録すると、同じ作品の別の回で、広告への決まった反応などを推定に使います。
      </p>
      <label className="archive-replay-window__field">
        作品名
        <input
          value={seriesName}
          list={seriesListId}
          onChange={(event) => dictionary.setSeriesName(event.currentTarget.value)}
          placeholder="例: 架空アニメ"
        />
      </label>
      <datalist id={seriesListId}>
        {seriesNames.map((name) => (
          <option key={name} value={name} />
        ))}
      </datalist>
      <p className="archive-replay-window__note">
        放送局によってCMが違うため、別の局の回は「架空アニメ（BS）」のように名前を分けてください。
      </p>
      <p role="status">{describeDictionary(dictionary, method)}</p>
      {dictionary.error ? (
        <p
          className="archive-replay-window__message archive-replay-window__message--error"
          role="alert"
        >
          {dictionary.error}
        </p>
      ) : null}
      {recorded ? (
        <p>
          この回は記録済みです（CM {recorded.segments.length}区間）。
          {approved.length > 0 && !hasSameSegments(recorded.segments, approved)
            ? "いまの承認済みの区間とは異なります。"
            : ""}
        </p>
      ) : null}
      {proposalCount > 0 ? (
        <p>未確認の提案が{proposalCount}件あります。CMなら承認してから記録してください。</p>
      ) : null}
      <Button
        className="archive-replay-window__secondary-button"
        disabled={!seriesName.trim() || approved.length === 0}
        onClick={() => void dictionary.record(approved)}
      >
        {recorded ? "この回を記録し直す" : "この回を確認済みとして記録"}（CM {approved.length}区間）
      </Button>
      <p className="archive-replay-window__note">
        承認済みの区間をCM、それ以外の時間をすべて本編として記録します。映像でCMをすべて確かめてから記録してください。
        保存するのは、3人以上が同じ頃に書いた文とその時刻、CMの区間です。
      </p>
      {episodes.length > 0 ? (
        <>
          <p>記録した回（{episodes.length}件）</p>
          <ul>
            {[...episodes]
              .sort((a, b) => a.seriesName.localeCompare(b.seriesName, "ja"))
              .map((episode) => {
                const label = `${episode.seriesName} ${formatReplayDate(episode.startAt)}`;
                return (
                  <li key={episode.id}>
                    {label}（CM {episode.segments.length}区間）{" "}
                    <Button
                      className="archive-replay-window__secondary-button"
                      onClick={() => {
                        if (
                          window.confirm(
                            `「${label}」の記録を削除します。元に戻せません。よろしいですか？`,
                          )
                        ) {
                          void dictionary.remove(episode.id);
                        }
                      }}
                    >
                      記録を削除
                    </Button>
                  </li>
                );
              })}
          </ul>
        </>
      ) : null}
    </details>
  );
}

function countPhrases({ dictionary: { knowledge } }: CmDictionaryController): number {
  return knowledge ? knowledge.adPhrases.size + knowledge.programPhrases.size : 0;
}

function describeDictionary(
  controller: CmDictionaryController,
  method: CmEstimationMethod,
): string {
  const { episodeCount, knowledge } = controller.dictionary;
  if (!controller.seriesName.trim()) return "作品名を入れると、記録した回を使えます。";
  if (!knowledge) return "この作品には、ほかに記録した回がありません。";
  const required = DEFAULT_CM_PHRASE_KNOWLEDGE_PARAMS.minConfirmed;
  if (episodeCount < required) {
    return `ほかに記録した回は${episodeCount}回です。あと${required - episodeCount}回記録すると使えます。`;
  }
  if (countPhrases(controller) === 0) {
    return `ほかに記録した回は${episodeCount}回ありますが、${required}回以上に共通する文がありません。`;
  }
  const phrases = `ほかに記録した${episodeCount}回から、CM中の文${knowledge.adPhrases.size}件・本編の文${knowledge.programPhrases.size}件`;
  return method === "evidence"
    ? `${phrases}を推定に使っています。`
    : `${phrases}が見つかりました。推定方式を「改善版」にすると使います。`;
}

function hasSameSegments(a: readonly CmTimeRange[], b: readonly CmTimeRange[]): boolean {
  const key = (segments: readonly CmTimeRange[]) =>
    segments
      .map(({ startSeconds, endSeconds }) => `${startSeconds}-${endSeconds}`)
      .sort()
      .join(",");
  return key(a) === key(b);
}
