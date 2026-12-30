import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vite-plus/test";

import { useReplayMoveHistory } from "./use-replay-move-history";

afterEach(cleanup);

describe("移動前へ戻るための控え", () => {
  it("移動した後に再生で進んだ秒数を足し、動画とのずれを移動前へ戻す", () => {
    const position = { current: 600 };
    const played = { current: 100 };
    const { result } = renderHook(() => useReplayMoveHistory(position, played));
    expect(result.current.canUndoMove).toBe(false);
    act(() => result.current.rememberMove());
    // 10:00から11:10へ移動し、8秒見た。
    position.current = 678;
    played.current = 108;
    expect(result.current.canUndoMove).toBe(true);
    let target: number | null = null;
    act(() => {
      target = result.current.takeReturnPosition();
    });
    expect(target).toBe(608);
    expect(result.current.canUndoMove).toBe(false);
  });

  it("続けて移動したときは新しい順に1つずつ戻し、読み直したら控えを捨てる", () => {
    const position = { current: 10 };
    const played = { current: 0 };
    const { result } = renderHook(() => useReplayMoveHistory(position, played));
    act(() => result.current.rememberMove());
    position.current = 50;
    act(() => result.current.rememberMove());
    const targets: (number | null)[] = [];
    act(() => {
      targets.push(result.current.takeReturnPosition());
    });
    act(() => {
      targets.push(result.current.takeReturnPosition());
    });
    act(() => {
      targets.push(result.current.takeReturnPosition());
    });
    expect(targets).toEqual([50, 10, null]);
    act(() => result.current.rememberMove());
    act(() => result.current.resetMoveHistory());
    expect(result.current.canUndoMove).toBe(false);
  });
});
