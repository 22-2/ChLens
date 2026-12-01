import normalizeWheel from "normalize-wheel";
import { type RefObject, useCallback, useEffect, useRef } from "react";
import { recordDebugEvent } from "src/app/debug/debug-log";

const TAB_SWITCH_WHEEL_DISTANCE_THRESHOLD = 1.5;
const TAB_SWITCH_WHEEL_BASE_COOLDOWN_MS = 150;
// 変更理由: ホイールボタンの押下・解放時にホイールが微小に回る（物理的なぶれ）マウスでは、
// 中クリックでタブを閉じた直後に wheel イベントが数発届き、選択タブがいくつも動いていた。
// 中ボタン操作の前後だけは切り替えを無視する。通常のホイール回転には影響しない。
const MIDDLE_BUTTON_MASK = 4;
const MIDDLE_BUTTON_WHEEL_GUARD_MS = 350;
// 変更理由: フリースピン（高速回転）式のホイールは、中クリックで弾かれると離した後も
// 惰性で回り続け、固定の猶予（350ms）を過ぎてから選択タブが連続で動いていた。
// 猶予内に始まったホイール入力は一続きのぶれとして扱い、入力がこの時間途切れるまで無視し続ける。
const MIDDLE_BUTTON_WHEEL_QUIET_GAP_MS = 200;
// 入力が起きてから処理されるまでにこれ以上かかったホイールは、遅れて届いたものとして記録する。
const DELAYED_WHEEL_LOG_THRESHOLD_MS = 100;

/**
 * 入力が起きてから、いま処理されるまでの遅れ（ms）。
 * 分離ウィンドウでは timeStamp の基準がその窓の時刻原点になるため、窓自身の performance で測る。
 */
function getDispatchDelayMs(e: UIEvent): number {
  const clock = e.view?.performance ?? performance;
  return Math.round(clock.now() - e.timeStamp);
}

/** タブバー上のホイールで、選択タブを前後に切り替える。 */
export function useTabBarWheelSwitch(
  barRef: RefObject<HTMLDivElement | null>,
  onStepTab: (delta: 1 | -1) => boolean,
): void {
  const lastWheelSwitchAtRef = useRef(0);
  // 中ボタンを最後に押した、または離した入力の発生時刻（Event.timeStamp）。
  const lastMiddleButtonAtRef = useRef(Number.NEGATIVE_INFINITY);
  // 中ボタン由来として無視している一続きのホイール入力。最後に無視した入力の発生時刻と件数を持つ。
  const suppressedWheelBurstRef = useRef<{
    startedAt: number;
    lastAt: number;
    count: number;
  } | null>(null);

  // ホイールは一覧のスクロールに使わず、選択タブを前後に切り替えるためだけに使う。
  // 一覧のスクロールはスクロールバーで行う。
  const handleWheel = useCallback(
    (e: WheelEvent) => {
      // 変更理由: 閾値未満や冷却中の入力でも既定のスクロールを起こさないよう、
      // 切り替えの判定より前に既定の動作を止める。
      e.preventDefault();
      // 中ボタン押下中、または操作直後のぶれは切り替えに使わない。
      // 変更理由: 処理した時刻（Date.now）で比べると、タブを閉じた後の再描画で
      // メインスレッドが詰まった間に溜まったぶれが、猶予を過ぎてからまとめて届き、
      // 一瞬置いてから選択タブが連続で動いていた。入力が起きた時刻どうしで比べ、
      // 処理の遅れに左右されないようにする。
      const sinceMiddleButtonMs = e.timeStamp - lastMiddleButtonAtRef.current;
      const burst = suppressedWheelBurstRef.current;
      const isNearMiddleButton =
        (e.buttons & MIDDLE_BUTTON_MASK) !== 0 ||
        sinceMiddleButtonMs < MIDDLE_BUTTON_WHEEL_GUARD_MS;
      const continuesBurst =
        burst !== null && e.timeStamp - burst.lastAt < MIDDLE_BUTTON_WHEEL_QUIET_GAP_MS;
      if (isNearMiddleButton || continuesBurst) {
        if (burst === null) {
          suppressedWheelBurstRef.current = {
            startedAt: e.timeStamp,
            lastAt: e.timeStamp,
            count: 1,
          };
          // 惰性の回転では入力が多数届くため、記録は一続きの始まりと終わりだけにする。
          recordDebugEvent("tabs", "中ボタン操作の前後のホイールを無視し始めました", {
            deltaX: e.deltaX,
            deltaY: e.deltaY,
            deltaMode: e.deltaMode,
            buttons: e.buttons,
            sinceMiddleButtonMs: Math.round(sinceMiddleButtonMs),
            dispatchDelayMs: getDispatchDelayMs(e),
          });
        } else {
          burst.lastAt = Math.max(burst.lastAt, e.timeStamp);
          burst.count += 1;
        }
        return;
      }
      if (burst !== null) {
        suppressedWheelBurstRef.current = null;
        recordDebugEvent("tabs", "中ボタン操作の前後のホイールの無視を終えました", {
          count: burst.count,
          durationMs: Math.round(burst.lastAt - burst.startedAt),
          quietGapMs: Math.round(e.timeStamp - burst.lastAt),
        });
      }
      const normalizedWheel = normalizeWheel(e);
      const wheelDistance = normalizedWheel.pixelX + normalizedWheel.pixelY;
      if (Math.abs(wheelDistance) < TAB_SWITCH_WHEEL_DISTANCE_THRESHOLD) {
        return;
      }

      const now = Date.now();
      const cooldownMs = Math.max(
        0,
        TAB_SWITCH_WHEEL_BASE_COOLDOWN_MS -
          2 * (Math.abs(normalizedWheel.pixelX) + Math.abs(normalizedWheel.pixelY)),
      );
      if (now - lastWheelSwitchAtRef.current < cooldownMs) {
        return;
      }

      // 変更理由: ブラウザごとの生の delta 符号差を normalize-wheel で吸収し、
      // 正規化後に正なら下/右、負なら上/左として一貫して扱う。
      const delta = wheelDistance > 0 ? 1 : -1;
      if (!onStepTab(delta)) {
        return;
      }
      lastWheelSwitchAtRef.current = now;
      // 再発時に原因を追えるよう、遅れて届いたホイールでの切り替えだけを記録する。
      // 通常の回転まで残すとリングバッファがほかの記録を押し流すため、遅れたものに限る。
      const dispatchDelayMs = getDispatchDelayMs(e);
      if (dispatchDelayMs >= DELAYED_WHEEL_LOG_THRESHOLD_MS) {
        recordDebugEvent("tabs", "遅れて届いたホイールでタブを切り替えました", {
          deltaX: e.deltaX,
          deltaY: e.deltaY,
          deltaMode: e.deltaMode,
          direction: delta,
          cooldownMs,
          sinceMiddleButtonMs: Math.round(sinceMiddleButtonMs),
          dispatchDelayMs,
        });
      }
    },
    [onStepTab],
  );

  useEffect(() => {
    const el = barRef.current;
    if (!el) return;
    const nativeHandler = (ev: WheelEvent) => handleWheel(ev);
    el.addEventListener("wheel", nativeHandler, { passive: false });

    // 中クリックでタブが閉じるとタブ要素が消え、解放時のイベントがバー外に届くことがある。
    // 押下はバーで、解放は所属する document 全体で拾い、記録を取りこぼさないようにする。
    const markMiddleButton = (ev: MouseEvent) => {
      if (ev.button === 1) lastMiddleButtonAtRef.current = ev.timeStamp;
    };
    const ownerDocument = el.ownerDocument;
    el.addEventListener("mousedown", markMiddleButton, true);
    ownerDocument.addEventListener("mouseup", markMiddleButton, true);
    return () => {
      el.removeEventListener("wheel", nativeHandler);
      el.removeEventListener("mousedown", markMiddleButton, true);
      ownerDocument.removeEventListener("mouseup", markMiddleButton, true);
    };
  }, [barRef, handleWheel]);
}
