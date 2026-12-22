import { createLogger } from "src/app/logger";

import type { CmEpisodeBurst } from "../domain/cm-estimation/phrase-profile";
import type { CmConfirmedEpisode } from "../domain/cm-estimation/series-dictionary";
import { CM_CUES } from "../domain/cm-estimation/types";

const logger = createLogger("archive-replay");

/** CMの位置を確認した回の保存先。作品ごとの辞書を、別の回を開いたときにも使えるようにする。 */
const STORE_NAME = "ArchiveReplayCmEpisodes";
const RECORD_VERSION = 1;

// platformのオブジェクトストアは、どの環境でもキーを "url" という項目で持つ。
// ここには作品名と開始時刻から作った記録のIDを入れ、スレのURLは保存しない。
interface StoredCmEpisode extends Omit<CmConfirmedEpisode, "id"> {
  url: string;
  version: typeof RECORD_VERSION;
}

async function getStore() {
  // platformは読み込み時に拡張機能APIへ触れるため、記録を読み書きするときだけ読み込む。
  const { platform } = await import("src/app/platform");
  return platform.storage.getStore(STORE_NAME);
}

/** 読めない記録は飛ばし、残りを放送順に返す。保存先を開けない場合は例外を投げる。 */
export async function loadCmEpisodes(): Promise<CmConfirmedEpisode[]> {
  const values = await (await getStore()).getAll();
  const episodes: CmConfirmedEpisode[] = [];
  for (const value of values) {
    if (isStoredEpisode(value)) episodes.push(fromStored(value));
    else logger.error("確認済みの回の記録の形式が違うため、読み飛ばしました", { value });
  }
  return episodes.sort((a, b) => a.startAt - b.startAt);
}

export async function saveCmEpisode({ id, ...rest }: CmConfirmedEpisode): Promise<void> {
  const record: StoredCmEpisode = { url: id, version: RECORD_VERSION, ...rest };
  await (await getStore()).put(record);
}

export async function deleteCmEpisode(id: string): Promise<void> {
  await (await getStore()).delete(id);
}

function fromStored({ url, version: _version, ...rest }: StoredCmEpisode): CmConfirmedEpisode {
  return { id: url, ...rest };
}

function isStoredEpisode(value: unknown): value is StoredCmEpisode {
  return (
    isRecord(value) &&
    value.version === RECORD_VERSION &&
    typeof value.url === "string" &&
    typeof value.seriesName === "string" &&
    Number.isFinite(value.startAt) &&
    Number.isFinite(value.durationSeconds) &&
    Array.isArray(value.segments) &&
    value.segments.every(isSegment) &&
    Array.isArray(value.bursts) &&
    value.bursts.every(isBurst)
  );
}

function isSegment(value: unknown): boolean {
  return (
    isRecord(value) && Number.isFinite(value.startSeconds) && Number.isFinite(value.endSeconds)
  );
}

function isBurst(value: unknown): value is CmEpisodeBurst {
  return (
    isRecord(value) &&
    typeof value.phraseKey === "string" &&
    Number.isFinite(value.startSeconds) &&
    Number.isFinite(value.firstSeconds) &&
    Number.isFinite(value.before60) &&
    Number.isFinite(value.after60) &&
    Array.isArray(value.cues) &&
    value.cues.every((cue) => (CM_CUES as readonly unknown[]).includes(cue))
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
