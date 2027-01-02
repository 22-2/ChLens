import { Button } from "src/view/browser/ui/Button";

import type { ProgramMarkersController } from "../browser/use-program-markers";
import { JIKKYO_CHANNELS } from "../domain/jikkyo-channels";
import { PROGRAM_MARKER_LEAD_SECONDS, type ProgramMarkerSymbol } from "../domain/program-markers";
import { formatReplayDuration } from "./archive-replay-window-helpers";

interface ProgramMarkerControlsProps {
  controller: ProgramMarkersController;
  onMove: (seconds: number) => void;
}

const MARKER_LABELS: Record<ProgramMarkerSymbol, string> = {
  OP: "OP",
  A: "Aパート",
  B: "Bパート",
  C: "Cパート",
  ED: "ED",
};

/**
 * 動画で区切りが始まったときに押し、実況をその位置へ合わせるボタン。
 * CMの長さを当てずに済むよう、区切りごとに合わせ直す。
 */
export function ProgramMarkerControls({ controller, onMove }: ProgramMarkerControlsProps) {
  const { channelId, selectChannel, findMarkers, status, markers, message } = controller;
  return (
    <section className="archive-replay-window__markers" aria-label="ニコニコ実況の目印">
      <div className="archive-replay-window__options">
        <label className="archive-replay-window__field">
          <span>放送局（ニコニコ実況）</span>
          <select value={channelId} onChange={(event) => selectChannel(event.currentTarget.value)}>
            <option value="">選んでください</option>
            {JIKKYO_CHANNELS.map(({ id, name }) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <Button
          className="archive-replay-window__secondary-button"
          loading={status === "loading"}
          disabled={!channelId}
          onClick={() => void findMarkers()}
        >
          CM明けの目印を探す
        </Button>
      </div>
      {markers.length > 0 ? (
        <>
          <div className="archive-replay-window__controls">
            {markers.map(({ symbol, seconds, people }) => (
              <Button
                key={`${symbol}-${seconds}`}
                className="archive-replay-window__secondary-button"
                title={`${people}人が「${symbol}」と書き込んだ時刻の${PROGRAM_MARKER_LEAD_SECONDS}秒前へ移動`}
                onClick={() => onMove(Math.max(0, seconds - PROGRAM_MARKER_LEAD_SECONDS))}
              >
                {MARKER_LABELS[symbol]}へ {formatReplayDuration(seconds)}
              </Button>
            ))}
          </div>
          <p className="archive-replay-window__note">
            動画でその場面が始まったときに押すと、実況の位置が合います。違ったら「移動前に戻る」で戻せます。
          </p>
        </>
      ) : null}
      {message ? (
        <p
          className={`archive-replay-window__message archive-replay-window__message--${status === "error" ? "error" : "warning"}`}
          role={status === "error" ? "alert" : "status"}
        >
          {message}
        </p>
      ) : null}
    </section>
  );
}
