import normalizeWheel from "normalize-wheel";
import { type RefObject, useCallback, useEffect, useRef } from "react";

const TAB_SWITCH_WHEEL_DISTANCE_THRESHOLD = 1.5;
const TAB_SWITCH_WHEEL_BASE_COOLDOWN_MS = 150;
// 変更理由: ホイールボタンの押下・解放時にホイールが微小に回る（物理的なぶれ）マウスでは、
// 中クリックでタブを閉じた直後に wheel イベントが数発届き、選択タブがいくつも動いていた。
// 中ボタン操作の前後だけは切り替えを無視する。通常のホイール回転には影響しない。
const MIDDLE_BUTTON_MASK = 4;
const MIDDLE_BUTTON_WHEEL_GUARD_MS = 350;

/** タブバー上のホイールで、選択タブを前後に切り替える。 */
export function useTabBarWheelSwitch(
  barRef: RefObject<HTMLDivElement | null>,
  onStepTab: (delta: 1 | -1) => boolean,
): void {
  const lastWheelSwitchAtRef = useRef(0);
  // 中ボタンを最後に押した、または離した時刻。
  const lastMiddleButtonAtRef = useRef(Number.NEGATIVE_INFINITY);

  // ホイールは一覧のスクロールに使わず、選択タブを前後に切り替えるためだけに使う。
  // 一覧のスクロールはスクロールバーで行う。
  const handleWheel = useCallback(
    (e: WheelEvent) => {
      // 変更理由: 閾値未満や冷却中の入力でも既定のスクロールを起こさないよう、
      // 切り替えの判定より前に既定の動作を止める。
      e.preventDefault();
      // 中ボタン押下中、または操作直後のぶれは切り替えに使わない。
      if (
        (e.buttons & MIDDLE_BUTTON_MASK) !== 0 ||
        Date.now() - lastMiddleButtonAtRef.current < MIDDLE_BUTTON_WHEEL_GUARD_MS
      ) {
        return;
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
      if (ev.button === 1) lastMiddleButtonAtRef.current = Date.now();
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
