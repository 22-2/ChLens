import { useState } from "react";
import { Button } from "src/view/browser/ui/Button";

import type { PreparedReplay } from "../browser/prepare-replay";
import type { ReplayPreparationController } from "../browser/use-replay-preparation";
import { JIKKYO_CHANNELS } from "../domain/jikkyo-channels";
import { formatReplayDate } from "./archive-replay-window-helpers";

interface ReplayQuickPreparationProps {
  controller: ReplayPreparationController;
  /** ログの読み込み中。読み込みと準備が同時に進まないようにする。 */
  disabled: boolean;
}

const STAGE_MESSAGES = {
  schedule: "放送日時と局を調べています",
  threads: "実況スレを探しています（索引サイトに負荷をかけないよう、間隔を空けて読みます）",
} as const;

/** 作品名と話数を入れるだけで、実況スレの読み込みと目印探しまで進める入力欄。 */
export function ReplayQuickPreparation({ controller, disabled }: ReplayQuickPreparationProps) {
  const { state, prepare, cancel } = controller;
  const [name, setName] = useState("");
  const [episode, setEpisode] = useState("");
  const running = state.status === "running";
  const episodeNumber = Number(episode);
  const canPrepare =
    !disabled && name.trim() !== "" && Number.isInteger(episodeNumber) && episodeNumber > 0;

  return (
    <section className="archive-replay-window__markers" aria-label="作品名と話数で準備">
      <form
        className="archive-replay-window__options"
        onSubmit={(event) => {
          event.preventDefault();
          if (canPrepare && !running) void prepare({ name: name.trim(), episode: episodeNumber });
        }}
      >
        <label className="archive-replay-window__field">
          <span>番組名（スレ名に使う略称でも可）</span>
          <input
            value={name}
            disabled={running}
            onChange={(event) => setName(event.currentTarget.value)}
          />
        </label>
        <label className="archive-replay-window__field archive-replay-window__field--small">
          <span>話数</span>
          <input
            type="number"
            min={1}
            step={1}
            value={episode}
            disabled={running}
            onChange={(event) => setEpisode(event.currentTarget.value)}
          />
        </label>
        <Button type="submit" loading={running} disabled={!canPrepare}>
          準備する
        </Button>
        {running ? (
          <Button
            type="button"
            className="archive-replay-window__secondary-button"
            onClick={cancel}
          >
            準備をやめる
          </Button>
        ) : null}
      </form>
      {running ? (
        <p className="archive-replay-window__note" role="status">
          {STAGE_MESSAGES[state.stage]}
        </p>
      ) : null}
      {state.status === "choose-work" ? (
        <div className="archive-replay-window__controls" role="group" aria-label="作品の候補">
          <span>どの作品ですか？</span>
          {state.works.map((work) => (
            <Button
              key={work.id}
              type="button"
              className="archive-replay-window__secondary-button"
              disabled={disabled}
              onClick={() => void prepare({ ...state.request, work })}
            >
              {work.title}
            </Button>
          ))}
        </div>
      ) : null}
      {state.status === "failed" ? (
        <p
          className="archive-replay-window__message archive-replay-window__message--error"
          role="alert"
        >
          {state.message}
        </p>
      ) : null}
      {state.status === "ready" ? (
        <p className="archive-replay-window__note" role="status">
          {describePrepared(state.replay)}
        </p>
      ) : null}
    </section>
  );
}

function describePrepared({
  work,
  episode,
  channelId,
  startAt,
  threads,
  notices,
}: PreparedReplay): string {
  const channel = JIKKYO_CHANNELS.find(({ id }) => id === channelId)?.name ?? channelId;
  return [
    `「${work.title}」第${episode}話（${channel} ${formatReplayDate(startAt)}）の実況スレを${threads.length}件見つけました。`,
    "関係のないスレがあれば、下のURL欄から消して読み込み直してください。",
    ...notices,
  ].join("");
}
