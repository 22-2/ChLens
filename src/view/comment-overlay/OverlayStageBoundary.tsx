import { Component, type ErrorInfo, type ReactNode } from "react";
import { createLogger } from "src/app/logger";

const logger = createLogger("view/comment-overlay");

/** 描画を作り直すまでの時間。落ち続けるときに、作り直しと記録が際限なく続かない間隔にする。 */
export const OVERLAY_STAGE_RECOVERY_DELAY_MS = 1_000;

interface OverlayStageBoundaryProps {
  /** 落ちたときの状況。記録だけで原因を絞れるようにする。 */
  describeContext: () => unknown;
  /** 落ちた原因になり得る表示中のコメントを捨てる。 */
  onFailed: () => void;
  children: ReactNode;
}

interface OverlayStageBoundaryState {
  failed: boolean;
}

/**
 * コメントの描画で起きた例外を受け止め、記録してから描画だけを作り直す。
 *
 * 変更理由: 境界が無いと、1回の例外でイベントの受け手ごと画面が消え、実況をOFF→ONしても
 * アプリを再起動するまでコメントが流れなかった。
 */
export class OverlayStageBoundary extends Component<
  OverlayStageBoundaryProps,
  OverlayStageBoundaryState
> {
  override state: OverlayStageBoundaryState = { failed: false };

  private recoveryTimer: ReturnType<typeof setTimeout> | null = null;

  static getDerivedStateFromError(): OverlayStageBoundaryState {
    return { failed: true };
  }

  override componentDidCatch(error: unknown, info: ErrorInfo): void {
    logger.error(
      "コメントOverlayの描画に失敗したため、作り直します:",
      error,
      this.props.describeContext(),
      info.componentStack,
    );
    this.props.onFailed();
    this.clearRecoveryTimer();
    this.recoveryTimer = setTimeout(() => {
      this.recoveryTimer = null;
      this.setState({ failed: false });
    }, OVERLAY_STAGE_RECOVERY_DELAY_MS);
  }

  override componentWillUnmount(): void {
    this.clearRecoveryTimer();
  }

  private clearRecoveryTimer(): void {
    if (this.recoveryTimer == null) return;
    clearTimeout(this.recoveryTimer);
    this.recoveryTimer = null;
  }

  override render(): ReactNode {
    return this.state.failed ? null : this.props.children;
  }
}
