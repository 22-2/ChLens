/**
 * 「CM記録を書き出す」のファイルを、映像の確認結果と突き合わせて採点する。
 *
 *   node scripts/evaluate-cm.ts <書き出した記録.json> <確認結果.json> [表に出す名前]
 *
 * 確認結果は推定を見ずに映像から作り、次の形で保存する（秒数は放送開始から。終了は含まない）。
 *   {
 *     "truth": [{ "startSeconds": 945, "endSeconds": 1015 }],
 *     "confirmed": [{ "startSeconds": 0, "endSeconds": 1500 }],
 *     "unconfirmed": [{ "startSeconds": 1500, "endSeconds": 1800, "reason": "録画の欠落" }],
 *     "syncPoints": [0, 1015, 1500]
 *   }
 */
import { readFileSync } from "node:fs";
import { basename, resolve } from "node:path";

import { runnerImport } from "vite";

import type {
  CmRecordScore,
  CmReview,
} from "../src/features/archive-replay/domain/cm-estimation/evaluation-record";
import type { CmExportedRecord } from "../src/features/archive-replay/domain/cm-estimation/exported-record";

type EvaluationModule =
  typeof import("../src/features/archive-replay/domain/cm-estimation/evaluation-record");

const METHOD_LABELS: Record<CmRecordScore["method"], string> = {
  baseline: "基準版",
  evidence: "改善版",
  "evidence-with-constraints": "改善版（制約あり）",
  "evidence-with-previous": "改善版（辞書：前の回だけ）",
  "evidence-with-others": "改善版（辞書：この回以外すべて）",
};

const readJson = (path: string): unknown => JSON.parse(readFileSync(path, "utf-8"));
/** 計算対象がない指標は0ではなく未評価とする。 */
const show = (value: number | null, unit = "") =>
  value === null ? "未評価" : `${Math.round(value * 10) / 10}${unit}`;
const percent = (value: number | null) =>
  value === null ? "未評価" : `${Math.round(value * 100)}%`;

function toRow(name: string, { method, target, evaluation }: CmRecordScore): string {
  const undecided = evaluation.undecidedPredictedCount;
  return `| ${[
    `${name}／${METHOD_LABELS[method]}（${target === "proposals" ? "提案" : "全候補"}）`,
    show(evaluation.confirmedSeconds),
    `${evaluation.predictedCount}${undecided ? `（ほか判定外${undecided}）` : ""}`,
    `${percent(evaluation.precision)}・${percent(evaluation.recall)}`,
    show(evaluation.falsePositiveSeconds),
    show(evaluation.missedSeconds),
    `${show(evaluation.meanStartErrorSeconds)}・${show(evaluation.meanEndErrorSeconds)}`,
    show(evaluation.meanLengthErrorSeconds),
    show(evaluation.maxCumulativeDifferenceSeconds),
  ].join(" | ")} |`;
}

const [recordPath, reviewPath, label] = process.argv.slice(2);
if (!recordPath || !reviewPath) {
  console.error("使い方: node scripts/evaluate-cm.ts <書き出した記録.json> <確認結果.json> [名前]");
  process.exit(1);
}

// 推定のコードは拡張子なしで import しているため、Nodeで直接読まずViteを通す。
const { module } = await runnerImport<EvaluationModule>(
  resolve(
    import.meta.dirname,
    "../src/features/archive-replay/domain/cm-estimation/evaluation-record.ts",
  ),
  { configFile: false },
);
const record = readJson(recordPath) as CmExportedRecord;
const scores = module.scoreCmRecord(record, readJson(reviewPath) as CmReview);
const name = label ?? basename(recordPath, ".json");

for (const { scope, episodeCount } of record.dictionaries ?? []) {
  console.log(`${METHOD_LABELS[`evidence-with-${scope}`]}に使った回: ${episodeCount}回`);
}

if (record.version < 3) {
  console.warn(
    "版2の記録です。アイキャッチと後半の開始を区別できないため、弱い根拠として扱います。",
  );
}
if (record.version < 4) {
  console.warn(
    "版3以前の記録です。OPとEDを区別できないため、改善版の結果は現在の画面と一致しません。",
  );
}
console.log(
  "| 作品・回／方式 | 確認秒数 | 提案数 | 適合率・再現率 | 本編誤除外秒 | CM見落とし秒 | 開始・終了の偏り | 長さの平均絶対誤差 | 最大累積ずれ |",
);
console.log("| --- | ---: | ---: | --- | ---: | ---: | --- | ---: | ---: |");
for (const score of scores) console.log(toRow(name, score));
for (const { method, target, evaluation } of scores) {
  const worst = evaluation.worstFalsePositive;
  if (target !== "proposals" || !worst) continue;
  console.log(
    `${METHOD_LABELS[method]}の最大の誤除外: ${worst.startSeconds}〜${worst.endSeconds}秒のうち${show(worst.seconds, "秒")}`,
  );
}
