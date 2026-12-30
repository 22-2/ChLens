import type { CmEvidenceKind } from "../domain/cm-estimation/bin-evidence";

const KIND_LABELS: Record<CmEvidenceKind, string> = {
  "enter-cue": "CM入りの発言",
  "during-cue": "CM中の発言",
  "return-cue": "CM明けの発言",
  resume: "複数人の「きた」などの反応",
  absent: "CMがないという発言",
  sponsor: "提供への反応",
  eyecatch: "アイキャッチ",
  "part-start": "後半の開始への反応",
  part: "パートへの感想",
  "drop-edge": "勢いの落ち込み",
  "rise-edge": "勢いの立ち上がり",
  surge: "レスの急増",
  "sustained-drop": "勢いの低下が続く",
  "quiet-inside": "区間全体が前後より静か",
  "busy-inside": "区間全体が前後より静かでない",
  "reply-chatter": "返信中心の雑談",
  "ad-reaction": "直後に勢いが落ちる定型文の集中",
  "known-ad-phrase": "過去回で広告と確認した文",
  music: "OP・EDへの反応",
  "music-burst": "OP・EDへの反応の集中",
  "opening-end": "OPの終わり",
  "ending-start": "EDの始まり",
  "known-program-phrase": "過去回で本編と確認した文",
  "line-repeat": "台詞の復唱",
};

/** 基準版の理由と、区間全体にかかる注意。 */
const FLAG_LABELS: Record<string, string> = {
  "cue-cm": "CMの発言",
  "cue-sponsor": "提供への反応",
  "activity-drop": "勢いの低下",
  "recovery-surge": "復帰の急増",
  "missing-recovery": "終了不明",
  "missing-start": "開始不明",
  "unobserved-gap": "取得漏れ・範囲外をまたぐ",
  manual: "手動で追加",
};

const GROUPS = [
  { prefix: "start:", label: "開始" },
  { prefix: "inside:", label: "内部" },
  { prefix: "end:", label: "終了" },
  { prefix: "counter:", label: "反証" },
] as const;

export interface CmReasonGroup {
  label: string;
  items: readonly string[];
}

/** 候補の理由を、開始・内部・終了の根拠と、反証・欠損などの注意に分けて表示用の文にする。 */
export function describeCmSegmentReasons(reasons: readonly string[]): CmReasonGroup[] {
  const groups: CmReasonGroup[] = GROUPS.map(({ prefix, label }) => ({
    label,
    items: reasons
      .filter((reason) => reason.startsWith(prefix))
      .map((reason) => labelOf(reason.slice(prefix.length))),
  }));
  const others = reasons
    .filter((reason) => !GROUPS.some(({ prefix }) => reason.startsWith(prefix)))
    .map(labelOf);
  return [...groups, { label: "注意・その他", items: others }].filter(
    (group) => group.items.length > 0,
  );
}

function labelOf(kind: string): string {
  return KIND_LABELS[kind as CmEvidenceKind] ?? FLAG_LABELS[kind] ?? kind;
}
