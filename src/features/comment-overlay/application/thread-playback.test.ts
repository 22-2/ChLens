import type { CommentOverlayControllerSnapshot } from "src/features/comment-overlay/application/controller";
import { getThreadPlayback } from "src/features/comment-overlay/application/thread-playback";
import { createIdleCommentOverlayState } from "src/features/comment-overlay/domain";
import { describe, expect, it } from "vite-plus/test";

const TARGET_URL = "https://example.com/test/read.cgi/board/1000000001/";
const NEXT_URL = "https://example.com/test/read.cgi/board/1000000002/";
const OTHER_URL = "https://example.com/test/read.cgi/board/1000000003/";

function createSnapshot(
  overrides: Partial<CommentOverlayControllerSnapshot> = {},
): CommentOverlayControllerSnapshot {
  return {
    state: { ...createIdleCommentOverlayState(), status: "running", targetThreadUrl: TARGET_URL },
    isPaused: false,
    handoffThreadUrl: null,
    visible: true,
    error: null,
    ...overrides,
  };
}

describe("getThreadPlayback", () => {
  it("実況の対象のスレだけを、流しているスレとして扱う", () => {
    const snapshot = createSnapshot();

    expect(getThreadPlayback(snapshot, TARGET_URL)).toEqual({
      isTarget: true,
      isHandoffPending: false,
      isFlowing: true,
      isPaused: false,
    });
    expect(getThreadPlayback(snapshot, OTHER_URL).isFlowing).toBe(false);
  });

  it("引き継ぎを待つ移動先も、流しているスレとして扱う", () => {
    expect(getThreadPlayback(createSnapshot({ handoffThreadUrl: NEXT_URL }), NEXT_URL)).toEqual({
      isTarget: false,
      isHandoffPending: true,
      isFlowing: true,
      isPaused: false,
    });
  });

  it("Overlayを非表示にしている間は、対象のスレでも流していない", () => {
    expect(getThreadPlayback(createSnapshot({ visible: false }), TARGET_URL)).toMatchObject({
      isTarget: true,
      isFlowing: false,
      isPaused: false,
    });
  });

  it("画面から隠れて一時停止した実況は、流している状態と区別する", () => {
    const snapshot = createSnapshot({ isPaused: true, handoffThreadUrl: NEXT_URL });

    for (const threadUrl of [TARGET_URL, NEXT_URL]) {
      expect(getThreadPlayback(snapshot, threadUrl)).toMatchObject({
        isFlowing: false,
        isPaused: true,
      });
    }
    expect(getThreadPlayback(snapshot, OTHER_URL).isPaused).toBe(false);
  });

  it("実況を止めている間は、対象として扱わない", () => {
    const snapshot = createSnapshot({ state: createIdleCommentOverlayState() });

    expect(getThreadPlayback(snapshot, TARGET_URL)).toEqual({
      isTarget: false,
      isHandoffPending: false,
      isFlowing: false,
      isPaused: false,
    });
  });
});
