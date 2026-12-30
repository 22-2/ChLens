/**
 * 外部CLIから読み取るための、直近ログのリングバッファ。
 *
 * 変更理由: Tauri版で起きた不具合は、利用者が見ていない間に通知なしで状態が変わることがあり、
 * 後から原因を追えなかった。console出力と状態遷移の記録を画面内に保持し、
 * CDP経由で `window.__chlensDebug.logs()` から取り出せるようにする。
 */

export type DebugLogLevel = "error" | "warn" | "info" | "log" | "event";

export interface DebugLogEntry {
  seq: number;
  /** epoch ms。CLIで期間指定するため数値で持つ。 */
  time: number;
  level: DebugLogLevel;
  /** recordDebugEvent で付ける分類。console由来は "console"。 */
  category: string;
  message: string;
  data?: unknown;
  stack?: string;
}

export interface DebugLogQuery {
  limit?: number;
  level?: DebugLogLevel;
  category?: string;
  /** この時刻（epoch ms）以降の記録だけを返す。 */
  since?: number;
  /** この時刻（epoch ms）以前の記録だけを返す。 */
  until?: number;
  /** 本文か付随データにこの文字列を含む記録だけを返す。大文字と小文字は区別しない。 */
  text?: string;
}

const MAX_ENTRIES = 1000;
const MAX_STRING_LENGTH = 2000;
// state() はペイン→タブ→ページと入れ子が深いため、ページの中身まで届く深さにする。
const MAX_DEPTH = 8;
// Cookieや認証トークンをCLI出力へ流さないよう、キー名で一律に伏せる。
// "sid" は "inside" などへ誤一致しないよう、キー全体が一致する場合だけ伏せる。
const SENSITIVE_KEY_PATTERN = /cookie|token|password|secret|authorization|^sid$/i;

const entries: DebugLogEntry[] = [];
const listeners = new Set<(entry: DebugLogEntry) => void>();
let nextSeq = 1;

function truncate(value: string): string {
  return value.length > MAX_STRING_LENGTH ? `${value.slice(0, MAX_STRING_LENGTH)}…` : value;
}

/** 循環参照・Error・巨大な値を含んでも JSON 化できる形へ変換する。 */
export function toSerializable(value: unknown, depth = 0, seen = new WeakSet<object>()): unknown {
  if (value == null || typeof value === "number" || typeof value === "boolean") return value;
  if (typeof value === "string") return truncate(value);
  if (typeof value === "bigint") return value.toString();
  if (typeof value === "function") return `[Function ${value.name || "anonymous"}]`;
  if (typeof value === "symbol") return value.toString();
  if (value instanceof Error) {
    return {
      name: value.name,
      message: truncate(value.message),
      stack: value.stack ? truncate(value.stack) : undefined,
      cause: value.cause === undefined ? undefined : toSerializable(value.cause, depth + 1, seen),
    };
  }
  if (typeof value !== "object") return "[Unknown]";
  if (seen.has(value)) return "[Circular]";
  if (depth >= MAX_DEPTH) return "[MaxDepth]";
  seen.add(value);

  if (Array.isArray(value)) {
    const items = value.slice(0, 100).map((item) => toSerializable(item, depth + 1, seen));
    return value.length > 100 ? [...items, `…(${value.length - 100} more)`] : items;
  }
  if (value instanceof Map) {
    return toSerializable(Object.fromEntries(value), depth, seen);
  }
  if (value instanceof Set) {
    return toSerializable([...value], depth, seen);
  }
  if (typeof Element !== "undefined" && value instanceof Element) {
    return `[Element ${value.tagName.toLowerCase()}]`;
  }

  const result: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(value)) {
    result[key] = SENSITIVE_KEY_PATTERN.test(key)
      ? "[redacted]"
      : toSerializable(child, depth + 1, seen);
  }
  return result;
}

function formatConsoleArgs(args: readonly unknown[]): string {
  return truncate(
    args
      .map((arg) => {
        if (typeof arg === "string") return arg;
        if (arg instanceof Error) return `${arg.name}: ${arg.message}`;
        try {
          return JSON.stringify(toSerializable(arg));
        } catch {
          return String(arg);
        }
      })
      .join(" "),
  );
}

function pushEntry(entry: Omit<DebugLogEntry, "seq" | "time">): void {
  const recorded: DebugLogEntry = { seq: nextSeq++, time: Date.now(), ...entry };
  entries.push(recorded);
  if (entries.length > MAX_ENTRIES) {
    entries.splice(0, entries.length - MAX_ENTRIES);
  }
  for (const listener of listeners) {
    listener(recorded);
  }
}

/**
 * 記録された1件ごとに呼ばれる購読を登録する。
 *
 * 変更理由: リングバッファは画面を閉じると消える。永続化など、記録の行き先を増やす側が
 * debug-log を書き換えずに済むよう、購読の口だけを用意した。購読側は例外を投げないこと
 * （投げると console の記録経路まで巻き込むため、失敗は購読側で扱う）。
 */
export function subscribeDebugLog(listener: (entry: DebugLogEntry) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * 状態遷移など、consoleへ出すほどではないが原因調査に必要な出来事を記録する。
 * 呼び出し元を追えるよう、既定でスタックトレースを付ける。
 */
export function recordDebugEvent(
  category: string,
  message: string,
  data?: unknown,
  options: { withStack?: boolean } = {},
): void {
  const { withStack = true } = options;
  pushEntry({
    level: "event",
    category,
    message,
    data: data === undefined ? undefined : toSerializable(data),
    // 先頭の "Error" 行と recordDebugEvent 自身の行は調査に不要なので落とす。
    stack: withStack ? new Error().stack?.split("\n").slice(2).join("\n") : undefined,
  });
}

/** 条件に合う記録のうち、新しいものから limit 件を元の順で返す。保存済みのログでも同じ条件を使う。 */
export function filterDebugLogs<T extends DebugLogEntry>(
  source: readonly T[],
  { limit = 200, level, category, since, until, text }: DebugLogQuery,
): T[] {
  const needle = text?.toLowerCase();
  const includesText = (entry: T): boolean =>
    needle == null ||
    entry.message.toLowerCase().includes(needle) ||
    (entry.data !== undefined && JSON.stringify(entry.data).toLowerCase().includes(needle));
  return source
    .filter(
      (entry) =>
        (level == null || entry.level === level) &&
        (category == null || entry.category === category) &&
        (since == null || entry.time >= since) &&
        (until == null || entry.time <= until) &&
        includesText(entry),
    )
    .slice(-Math.max(1, limit));
}

export function queryDebugLogs(query: DebugLogQuery = {}): DebugLogEntry[] {
  return filterDebugLogs(entries, query);
}

export function clearDebugLogs(): void {
  entries.length = 0;
}

const CAPTURED_CONSOLE_LEVELS = ["error", "warn", "info", "log"] as const;
let consoleCaptureInstalled = false;

/** console出力を元の出力先へ流しつつ、リングバッファにも複製する。 */
export function installConsoleCapture(target: Console = console): void {
  if (consoleCaptureInstalled) return;
  consoleCaptureInstalled = true;

  for (const level of CAPTURED_CONSOLE_LEVELS) {
    const original = target[level].bind(target);
    target[level] = (...args: unknown[]) => {
      original(...args);
      try {
        const error = args.find((arg): arg is Error => arg instanceof Error);
        pushEntry({
          level,
          category: "console",
          message: formatConsoleArgs(args),
          stack: error?.stack ? truncate(error.stack) : undefined,
        });
      } catch (captureError: unknown) {
        // 記録の失敗で本来のログ出力や呼び出し元の処理を止めないよう、元の出力先へだけ報告する。
        original("[ChLens Debug] consoleログの記録に失敗しました:", captureError);
      }
    };
  }
}

let runtimeErrorCaptureInstalled = false;

// 変更理由: ResizeObserver の通知がフレーム内に収まらないと、ブラウザは下記の文言を error イベントとして配る。
// アプリのコードが投げた例外ではなく、描画も次のフレームで続くため、エラーではなく警告として残す。
const RESIZE_OBSERVER_LOOP_NOTICE =
  /^ResizeObserver loop (?:completed with undelivered notifications|limit exceeded)/;

function isResizeObserverLoopNotice(message: string): boolean {
  return RESIZE_OBSERVER_LOOP_NOTICE.test(message);
}

// 変更理由: 警告の時刻だけでは、どの操作の後に出たのかが分からず原因を絞れなかった。
// 直前の操作・スクロール・出来事を警告と一緒に残す。文字入力の中身は残さない（検索語や投稿文が入るため）。
const CONTROL_SELECTOR =
  "button, a, input, select, textarea, [role='button'], [role='menuitem'], [role='tab'], [aria-label], [title]";
const MAX_CONTROL_TEXT_LENGTH = 30;

interface RecentInput {
  target: string;
  time: number;
}

let lastInput: RecentInput | null = null;
let lastScrollTime: number | null = null;

function describePointerTarget(target: EventTarget | null): string {
  if (!(target instanceof Element)) return "要素以外";
  const control = target.closest(CONTROL_SELECTOR) ?? target;
  const label = control.getAttribute("aria-label") ?? control.getAttribute("title");
  if (label) return label;
  // ボタンの文言だけを残す。リンクや本文の文字は、ログに残さない。
  if (control.tagName === "BUTTON") {
    const text = control.textContent?.trim().slice(0, MAX_CONTROL_TEXT_LENGTH) ?? "";
    return `button「${text}」`;
  }
  return control.tagName.toLowerCase();
}

function describeKey(key: string): string {
  // 1文字はキー入力の内容そのものなので残さず、Enter や ArrowDown などのキー名だけを残す。
  return key.length === 1 ? "文字入力" : key;
}

function findLastDebugEvent(): DebugLogEntry | undefined {
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    if (entries[index].level === "event") return entries[index];
  }
  return undefined;
}

function describeRecentActivity(now: number): Record<string, unknown> {
  const lastEvent = findLastDebugEvent();
  return {
    lastInput: lastInput ? { target: lastInput.target, agoMs: now - lastInput.time } : null,
    lastScrollAgoMs: lastScrollTime == null ? null : now - lastScrollTime,
    lastEvent: lastEvent
      ? { category: lastEvent.category, message: lastEvent.message, agoMs: now - lastEvent.time }
      : null,
  };
}

/**
 * 未捕捉の例外と未処理のPromise拒否を記録する。
 *
 * 変更理由: 描画中の例外は console を通らないため、画面が操作不能になってもログに残らなかった。
 * window の error / unhandledrejection を拾い、再現時に原因を後から追えるようにする。
 */
export function installRuntimeErrorCapture(
  target: Pick<Window, "addEventListener"> = window,
): void {
  if (runtimeErrorCaptureInstalled) return;
  runtimeErrorCaptureInstalled = true;

  target.addEventListener("error", (event: ErrorEvent) => {
    if (isResizeObserverLoopNotice(event.message)) {
      pushEntry({
        level: "warn",
        category: "runtime",
        message: event.message,
        data: describeRecentActivity(Date.now()),
      });
      return;
    }
    const detail = event.filename ? `${event.filename}:${event.lineno}` : "不明な位置";
    recordRuntimeError(`未捕捉の例外 (${detail})`, event.error ?? event.message);
  });
  target.addEventListener("unhandledrejection", (event: PromiseRejectionEvent) => {
    recordRuntimeError("未処理のPromise拒否", event.reason);
  });

  // 操作とスクロールは時刻だけを覚え、ログには残さない（件数が多く、ログを押し流すため）。
  // 捕捉段階で受けるのは、要素の中のイベントも window まで届くようにするため。
  target.addEventListener(
    "pointerdown",
    (event: PointerEvent) => {
      lastInput = { target: describePointerTarget(event.target), time: Date.now() };
    },
    true,
  );
  target.addEventListener(
    "keydown",
    (event: KeyboardEvent) => {
      lastInput = { target: describeKey(event.key), time: Date.now() };
    },
    true,
  );
  target.addEventListener(
    "scroll",
    () => {
      lastScrollTime = Date.now();
    },
    true,
  );
}

function recordRuntimeError(message: string, error: unknown): void {
  const reason = error instanceof Error ? error.message : String(error);
  pushEntry({
    level: "error",
    category: "runtime",
    message: `${message}: ${reason}`,
    stack: error instanceof Error && error.stack ? truncate(error.stack) : undefined,
  });
}

export function resetDebugLogForTest(): void {
  entries.length = 0;
  listeners.clear();
  nextSeq = 1;
  lastInput = null;
  lastScrollTime = null;
}
