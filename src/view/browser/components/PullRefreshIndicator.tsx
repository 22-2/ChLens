import "src/view/browser/styles/components/PullRefreshIndicator.css";

import { createPortal } from "react-dom";
import { usePullRefresh } from "src/view/browser/hooks/use-pull-refresh";
import { Spinner } from "src/view/browser/ui/Spinner";

export function PullRefreshIndicator(props: Parameters<typeof usePullRefresh>[0]) {
  const { edge, containerRef } = props;
  const pull = usePullRefresh(props);
  if (pull.state === "idle") return null;
  const host = containerRef.current?.closest(".content-area");
  if (!host) return null;
  const label =
    pull.state === "pulling"
      ? "引っ張って更新"
      : pull.state === "ready"
        ? "離して更新"
        : pull.state === "refreshing"
          ? "更新中…"
          : pull.state === "error"
            ? "更新に失敗しました"
            : "更新しました";
  return createPortal(
    <div className={`pull-refresh pull-refresh--${edge}`} role="status" aria-live="polite">
      {pull.state === "refreshing" ? (
        <Spinner size="xs" aria-label="更新中" />
      ) : pull.state === "pulling" || pull.state === "ready" ? (
        <span className="pull-refresh__track">
          <span
            className="pull-refresh__progress"
            style={{ transform: `scaleX(${pull.progress})` }}
          />
        </span>
      ) : null}
      <span>{label}</span>
    </div>,
    host,
  );
}
