/**
 * スクロール容器の最下部への移動を、その容器を持つ仮想リストへ依頼するイベント。
 *
 * 変更理由: 仮想リストは未計測のレスを推定の高さで並べるため、スレを開いた直後は
 * `scrollHeight` が実際より小さい。そこへ `scrollTop = scrollHeight` と一度だけ書き込むと、
 * 最下部のレスを実測した後に全体が伸びて、最下部の少し手前で止まっていた。
 * 実測のたびに目標を取り直せるのは仮想リストだけなので、移動の実行は仮想リストに任せる。
 *
 * 受け取る仮想リストがないページ（通常の一覧など）では、呼び出し側が直接移動する。
 */
export const SCROLL_TO_END_REQUEST_EVENT = "chlens-scroll-to-end-request";

/**
 * 最下部への移動を依頼する。仮想リストが受け取って移動を始めたら true を返す。
 * false のときは受け取る側がないため、呼び出し側が自分で移動する。
 */
export function requestScrollToEnd(container: HTMLElement, eventWindow: Window): boolean {
  // 別窓へ描画したページでは、その窓のEventを使わないと容器のリスナーへ届かない。
  const EventConstructor = (eventWindow as Window & typeof globalThis).Event;
  const event = new EventConstructor(SCROLL_TO_END_REQUEST_EVENT, { cancelable: true });
  container.dispatchEvent(event);
  return event.defaultPrevented;
}
