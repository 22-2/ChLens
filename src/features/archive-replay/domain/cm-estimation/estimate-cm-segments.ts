import { binCmPosts, type CmBin } from "./binning";
import { type CmTimeRange, detectCmCoverage, overlapsUnobserved } from "./coverage";
import { scoreCmBins } from "./scoring";
import { detectCmSurges } from "./surge";
import {
  type CmEstimationParams,
  type CmPostFeatures,
  type CmSegment,
  DEFAULT_CM_ESTIMATION_PARAMS,
} from "./types";

/**
 * 改善版のために分けた発言も、基準版ではCMへの言及としてまとめて数える。
 * 改善版と比べる土台なので、発言の分類を直しても基準版の出力は変えない。
 */
function hasCmMention({ cues }: CmBin): boolean {
  return cues.cm + cues.mention + cues.reopen > 0;
}

/** 手がかりを芯にし、復帰の反応・レスの急増・勢いの回復のいずれかまでを候補にする。 */
export function estimateCmSegments(
  posts: readonly CmPostFeatures[],
  durationSeconds: number,
  params: CmEstimationParams = DEFAULT_CM_ESTIMATION_PARAMS,
  knownGaps: readonly CmTimeRange[] = [],
): CmSegment[] {
  const coverage = detectCmCoverage(posts, durationSeconds, knownGaps);
  const bins = scoreCmBins(
    binCmPosts(posts, durationSeconds, params.binSeconds, coverage),
    params.baselineWindowSeconds,
  );
  const surges = detectCmSurges(posts, durationSeconds, params);
  const segments: CmSegment[] = [];
  let index = 0;
  while (index < bins.length) {
    const core = bins[index];
    const strong = hasCmMention(core) || core.cues.sponsor > 0;
    const drop = core.activityRatio !== null && core.activityRatio <= params.activityDropRatio;
    if (!strong && !drop) {
      index++;
      continue;
    }
    const start = Math.max(0, core.startSeconds - (strong ? params.startLeadSeconds : 0));
    const reasons = new Set<string>();
    let confidence = 0;
    let cursor = index;
    let recovery = Math.min(durationSeconds, start + params.maxSegmentSeconds);
    let hasRecovery = false;
    // CMに入った直後もCMへの反応でレスが急増することがあるため、芯の直後の急増は復帰とみなさない。
    const surgeFrom = core.startSeconds + params.surgeGuardSeconds;
    for (
      ;
      cursor < bins.length && bins[cursor].startSeconds < start + params.maxSegmentSeconds;
      cursor++
    ) {
      const bin = bins[cursor];
      const surge =
        cursor > index
          ? surges.find(
              (candidate) =>
                candidate.onsetSeconds >= Math.max(bin.startSeconds, surgeFrom) &&
                candidate.onsetSeconds < bin.startSeconds + params.binSeconds,
            )
          : undefined;
      if (surge) {
        // 急増の立ち上がりは秒単位でわかるので、集計区間の先頭より正確な境界にできる。
        recovery = surge.onsetSeconds - params.endLeadSeconds;
        hasRecovery = true;
        reasons.add("recovery-surge");
        break;
      }
      if (
        cursor > index &&
        (bin.cues.return + bin.cues.resume > 0 ||
          (drop && bin.activityRatio !== null && bin.activityRatio >= params.recoveryRatio))
      ) {
        recovery = bin.startSeconds - params.endLeadSeconds;
        hasRecovery = true;
        break;
      }
      if (hasCmMention(bin)) {
        reasons.add("cue-cm");
        confidence = Math.max(confidence, params.cueConfidence);
      }
      if (bin.cues.sponsor > 0) {
        reasons.add("cue-sponsor");
        confidence = Math.max(confidence, params.sponsorConfidence);
      }
      if (bin.activityRatio !== null && bin.activityRatio <= params.activityDropRatio) {
        reasons.add("activity-drop");
        confidence = Math.max(confidence, params.activityConfidence);
      }
    }
    // 終了の手がかりがないまま最大長まで広げると本編を巻き込みやすい。
    // 候補には残すが、利用者へ自動提案する根拠としては扱わない。
    if (!hasRecovery) {
      confidence = Math.min(confidence, params.activityConfidence);
      reasons.add("missing-recovery");
    }
    const end = Math.min(
      durationSeconds,
      start + params.maxSegmentSeconds,
      Math.max(start + params.minSegmentSeconds, recovery),
    );
    // 取得漏れをまたぐ候補は、境界が空白の端に引きずられている恐れがあるため参考表示に限る。
    if (
      overlapsUnobserved(
        { startSeconds: start, endSeconds: end },
        coverage,
        params.startLeadSeconds,
      )
    ) {
      confidence = Math.min(confidence, params.activityConfidence);
      reasons.add("unobserved-gap");
    }
    if (end > start) {
      const previous = segments.at(-1);
      if (
        previous &&
        hasRecovery &&
        !previous.reasons.includes("missing-recovery") &&
        start <= previous.endSeconds &&
        end - previous.startSeconds <= params.maxSegmentSeconds
      ) {
        previous.endSeconds = Math.max(previous.endSeconds, end);
        previous.confidence = Math.max(previous.confidence, confidence);
        previous.reasons = [...new Set([...previous.reasons, ...reasons])];
      } else {
        segments.push({
          id: `cm-${start}-${end}`,
          startSeconds: start,
          endSeconds: end,
          confidence,
          reasons: [...reasons],
          status: "candidate",
        });
      }
    }
    // 同じ芯を何度も候補化しない一方、復帰点自身は次の判定に残す。
    index = Math.max(index + 1, cursor);
  }
  return segments;
}
