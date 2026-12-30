import { Button } from "src/view/browser/ui/Button";

import type { ReplayFollowMode } from "../browser/use-main-thread-publisher";

interface MainThreadControlsProps {
  disabled: boolean;
  canReveal: boolean;
  onReveal: () => void;
  followMode: ReplayFollowMode;
  onFollowModeChange: (mode: ReplayFollowMode) => void;
  autoScroll: boolean;
  onAutoScrollChange: (enabled: boolean) => void;
}

/** アプリ本体のスレ画面を、再生にどう合わせるかを選ぶ操作。 */
export function MainThreadControls({
  disabled,
  canReveal,
  onReveal,
  followMode,
  onFollowModeChange,
  autoScroll,
  onAutoScrollChange,
}: MainThreadControlsProps) {
  return (
    <div className="archive-replay-window__main-thread-controls">
      <Button
        className="archive-replay-window__secondary-button"
        onClick={onReveal}
        disabled={!canReveal}
      >
        再生中のスレをアプリ本体で開く
      </Button>
      <label className="archive-replay-window__follow-toggle">
        アプリ本体のスレ画面の追従
        <select
          aria-label="アプリ本体のスレ画面の追従"
          value={followMode}
          disabled={disabled}
          onChange={(event) => onFollowModeChange(event.currentTarget.value as ReplayFollowMode)}
        >
          <option value="off">無効</option>
          <option value="live">ライブ再現</option>
          <option value="position">再生位置バー</option>
        </select>
      </label>
      <label
        className="archive-replay-window__follow-toggle"
        title="無効にすると、再生を続けたままスレ画面を自由にスクロールできます"
      >
        <input
          type="checkbox"
          checked={autoScroll}
          disabled={disabled || followMode === "off"}
          onChange={(event) => onAutoScrollChange(event.currentTarget.checked)}
        />
        再生に合わせて自動スクロール
      </label>
      <p className="archive-replay-window__note">
        スレ画面のレスをダブルクリックすると、そのレスの時刻へ再生位置を移します。
        {followMode === "live" ? "先のレスから選ぶときは「再生位置バー」に切り替えます。" : null}
      </p>
    </div>
  );
}
