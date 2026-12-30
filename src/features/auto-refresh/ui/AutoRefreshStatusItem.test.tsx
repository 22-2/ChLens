import "@testing-library/jest-dom/vitest";

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import {
  useMainstreamCheckStore,
  usePublishMainstreamCheck,
} from "src/features/auto-refresh/browser/mainstream-check-store";
import {
  manualPauseKey,
  useManualPauseStore,
} from "src/features/auto-refresh/browser/manual-pause-store";
import {
  usePublishThreadFetch,
  useThreadFetchStore,
} from "src/features/auto-refresh/browser/thread-fetch-store";
import { AutoRefreshStatusItem } from "src/features/auto-refresh/ui/AutoRefreshStatusItem";
import { container } from "src/service-container/index";
import { StatusBar, StatusBarProvider } from "src/view/browser/components/StatusBar";
import type { Page } from "src/view/browser/types";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

// 変更理由: container.config.set は IConfig のメソッドとして参照すると unbound-method に当たるため、
// 保存先の検証は独立したモックに対して行う。
const configSet = vi.hoisted(() => vi.fn());
const getRateLimitRemainingMs = vi.hoisted(() => vi.fn(async (_url: string) => 0));

vi.mock("src/app/platform", () => ({ platform: { http: { getRateLimitRemainingMs } } }));

const mocks = vi.hoisted(() => ({
  viewTab: { id: "tab-a" },
  dispatch: vi.fn(),
  viewPage: {
    type: "thread",
    title: "スレッド",
    threadUrl: "https://example.com/test/read.cgi/software/1/",
  } as Page,
  autoRefreshPanel: {
    panelKind: "thread" as "thread" | "threadList" | null,
    isOnThread: true,
    isEnabled: false,
    isNextThreadWaiting: false,
    intervalSec: 30,
    toggle: vi.fn(),
    setIntervalSec: vi.fn(),
  },
  autoNextThreadSetting: {
    enabled: false,
    mode: "balanced" as const,
    setEnabled: vi.fn(),
    setMode: vi.fn(),
  },
  popupAutoScrollPauseSetting: {
    enabled: true,
    setEnabled: vi.fn(),
  },
  canAutoScroll: false,
  isPaused: false,
}));

vi.mock("src/view/browser/state/tabs/use-tab-store", () => ({
  useTabStore: () => ({
    viewPage: mocks.viewPage,
    viewTab: mocks.viewTab,
    dispatch: mocks.dispatch,
  }),
}));

vi.mock("src/features/auto-refresh/browser/use-auto-refresh-panel", () => ({
  MIN_INTERVAL_SEC: 5,
  MAX_INTERVAL_SEC: 120,
  MIN_BOARD_INTERVAL_SEC: 20,
  MAX_BOARD_INTERVAL_SEC: 300,
  useAutoRefreshPanel: () => mocks.autoRefreshPanel,
}));

vi.mock("src/features/next-thread/browser/use-auto-next-thread-setting", () => ({
  useAutoNextThreadSetting: () => mocks.autoNextThreadSetting,
}));

vi.mock("src/features/auto-refresh/browser/use-popup-auto-scroll-pause-setting", () => ({
  usePopupAutoScrollPauseSetting: () => mocks.popupAutoScrollPauseSetting,
}));

vi.mock("src/features/auto-refresh/browser/use-auto-scroll-state", () => ({
  useAutoScrollState: () => ({
    canAutoScroll: mocks.canAutoScroll,
    isAutoScrolling: false,
    isPaused: mocks.isPaused,
  }),
}));

function createRect(): DOMRect {
  return {
    x: 0,
    y: 0,
    top: 120,
    bottom: 144,
    left: 48,
    right: 160,
    width: 112,
    height: 24,
    toJSON: () => ({}),
  } as DOMRect;
}

function finishTurn(spinner: Element) {
  // jsdomにAnimationEventがない場合はReactがWebKit名へ切り替えるため、同じイベント名を使う。
  const name = "AnimationEvent" in window ? "animationiteration" : "webkitAnimationIteration";
  fireEvent(spinner, new Event(name, { bubbles: true }));
}

function renderItem() {
  return render(
    <StatusBarProvider>
      <AutoRefreshStatusItem />
      <StatusBar />
    </StatusBarProvider>,
  );
}

const THREAD_URL = "https://example.com/test/read.cgi/software/1/";

function FetchPublisher({ isFetching }: { isFetching: boolean }) {
  usePublishThreadFetch("tab-a", THREAD_URL, isFetching);
  return null;
}

describe("AutoRefreshStatusItem", () => {
  beforeEach(() => {
    useManualPauseStore.setState({ paused: {} });
    useMainstreamCheckStore.setState({ checking: {} });
    useThreadFetchStore.setState({ startedAt: {} });
    mocks.viewPage = {
      type: "thread",
      title: "スレッド",
      threadUrl: "https://example.com/test/read.cgi/software/1/",
    };
    mocks.autoRefreshPanel = {
      panelKind: "thread",
      isOnThread: true,
      isEnabled: false,
      isNextThreadWaiting: false,
      intervalSec: 30,
      toggle: vi.fn(),
      setIntervalSec: vi.fn(),
    };
    mocks.autoNextThreadSetting = {
      enabled: false,
      mode: "balanced",
      setEnabled: vi.fn(),
      setMode: vi.fn(),
    };
    mocks.popupAutoScrollPauseSetting = {
      enabled: true,
      setEnabled: vi.fn(),
    };
    mocks.canAutoScroll = false;
    mocks.isPaused = false;

    configSet.mockReset();
    container.config = {
      get: vi.fn((key: string) => {
        if (key === "auto_load_second_board") {
          return "0";
        }
        return "0";
      }),
      set: configSet,
      getAll: () => ({}),
      ready: (callback: () => void) => callback(),
    };
    container.message = {
      on: vi.fn(),
      off: vi.fn(),
      send: vi.fn(),
    };
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
    vi.useRealTimers();
    getRateLimitRemainingMs.mockReset().mockResolvedValue(0);
  });

  it("アイコンから自動更新を一時停止し、再開できる", () => {
    mocks.autoRefreshPanel.isEnabled = true;
    mocks.canAutoScroll = true;
    const view = renderItem();
    expect(view.container.querySelector(".lucide-circle-pause")).toBeInTheDocument();
    expect(view.container.querySelector(".auto-refresh-pause__spinner")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "自動更新を一時停止" }));
    expect(mocks.autoRefreshPanel.toggle).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "自動更新を再開" })).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "自動更新を再開" }).querySelector(".lucide-circle-play"),
    ).toBeInTheDocument();
    expect(view.container.querySelector(".icon--spinning")).not.toBeInTheDocument();
    expect(view.container.querySelector(".status-bar")).toHaveClass("status-bar--active");
    fireEvent.click(screen.getByRole("button", { name: "自動更新を再開" }));
    expect(screen.getByRole("button", { name: "自動更新を一時停止" })).toBeInTheDocument();
  });

  it.each(["thread", "threadList"] as const)(
    "%s の自動更新がOFFなら再生アイコンから開始できる",
    (kind) => {
      mocks.autoRefreshPanel.panelKind = kind;
      const view = renderItem();
      const start = screen.getByRole("button", { name: "自動更新を開始" });
      expect(start.querySelector(".lucide-circle-play")).toBeInTheDocument();
      fireEvent.click(start);
      expect(mocks.autoRefreshPanel.toggle).toHaveBeenCalledTimes(1);
      expect(view.container.querySelector(".status-bar--active")).not.toBeInTheDocument();
    },
  );

  it("表示形式だけを切り替え、自動更新の開始や間隔変更を発火しない", () => {
    renderItem();
    const button = screen.getByRole("button", { name: /^(スレッド|スレ一覧)自動更新:/ });
    Object.defineProperty(button, "getBoundingClientRect", { value: () => createRect() });
    fireEvent.click(button);
    const select = screen.getByLabelText("表示形式");
    expect(select).toHaveValue("normal");
    fireEvent.change(select, { target: { value: "live-chat" } });
    // タブ状態ではなく設定へ保存し、新しいタブや再起動後も同じ表示形式を使う。
    expect(configSet).toHaveBeenCalledWith("thread_display_mode", "live-chat");
    expect(select).toHaveValue("live-chat");
    expect(mocks.dispatch).not.toHaveBeenCalled();
    expect(mocks.autoRefreshPanel.toggle).not.toHaveBeenCalled();
    expect(mocks.autoRefreshPanel.setIntervalSec).not.toHaveBeenCalled();
  });

  it("スレッド用ミニウィンドウを開き、同じボタンの再クリックで閉じる", () => {
    renderItem();

    const button = screen.getByRole("button", { name: /^(スレッド|スレ一覧)自動更新:/ });
    Object.defineProperty(button, "getBoundingClientRect", {
      configurable: true,
      value: () => createRect(),
    });

    fireEvent.click(button);

    expect(screen.getByText("スレッド自動更新")).toBeInTheDocument();
    expect(screen.getByText("自動次スレ移動")).toBeInTheDocument();
    expect(screen.queryByRole("radio")).not.toBeInTheDocument();

    fireEvent.pointerDown(button);
    fireEvent.click(button);

    expect(screen.queryByText("スレッド自動更新")).not.toBeInTheDocument();
  });

  it("スレ一覧では別内容のミニウィンドウを表示する", () => {
    mocks.viewPage = {
      type: "threadList",
      title: "板",
      boardUrl: "https://example.com/software/",
      boardTitle: "Software",
    };
    mocks.autoRefreshPanel = {
      panelKind: "threadList",
      isOnThread: false,
      isEnabled: false,
      isNextThreadWaiting: false,
      intervalSec: 40,
      toggle: vi.fn(),
      setIntervalSec: vi.fn(),
    };

    renderItem();

    const button = screen.getByRole("button", { name: /スレ一覧自動更新/ });
    Object.defineProperty(button, "getBoundingClientRect", {
      configurable: true,
      value: () => createRect(),
    });

    fireEvent.click(button);

    expect(screen.getByText("スレ一覧自動更新")).toBeInTheDocument();
    expect(
      screen.getByText("スレ一覧を開いている間だけ、同じタブで自動更新します"),
    ).toBeInTheDocument();
    expect(screen.queryByText("自動スクロールスタイル")).not.toBeInTheDocument();
  });

  it("スレッドでもスレ一覧でもないページでは表示しない", () => {
    mocks.viewPage = {
      type: "boardList",
      title: "ホーム",
    };
    mocks.autoRefreshPanel = {
      panelKind: null,
      isOnThread: false,
      isEnabled: false,
      isNextThreadWaiting: false,
      intervalSec: 30,
      toggle: vi.fn(),
      setIntervalSec: vi.fn(),
    };

    renderItem();

    expect(screen.queryByRole("button", { name: /自動更新/ })).toBeNull();
  });

  it("過去実況の読み取り専用スレッドでは自動更新の操作を表示しない", () => {
    mocks.autoRefreshPanel = {
      ...mocks.autoRefreshPanel,
      panelKind: null,
      isOnThread: false,
      isEnabled: false,
      isNextThreadWaiting: false,
    };

    renderItem();

    expect(screen.queryByRole("button", { name: /自動更新/ })).toBeNull();
    expect(screen.queryByText("スレッド自動更新")).toBeNull();
  });

  it("ポップアップ表示中の一時停止状態をホバーラベルで示す", () => {
    mocks.autoRefreshPanel = {
      panelKind: "thread",
      isOnThread: true,
      isEnabled: true,
      isNextThreadWaiting: false,
      intervalSec: 30,
      toggle: vi.fn(),
      setIntervalSec: vi.fn(),
    };
    mocks.isPaused = true;

    renderItem();

    expect(
      screen.getByRole("button", {
        name: /一時停止中（ポップアップ表示中, 30秒間隔）/,
      }),
    ).toBeInTheDocument();
    expect(screen.getByText("30 s")).toBeInTheDocument();
  });

  it("アイコンの横に現在の更新間隔を表示する", () => {
    renderItem();

    expect(screen.getByText("30 s")).toBeInTheDocument();
  });

  it.each([
    { follow: true, paused: false, label: "追従中" },
    { follow: false, paused: false, label: "待機中" },
    { follow: true, paused: true, label: "一時停止中" },
  ])("追従状態をステータスバーに表示する: $label", ({ follow, paused, label }) => {
    mocks.autoRefreshPanel.isEnabled = true;
    mocks.canAutoScroll = follow;
    mocks.isPaused = paused;
    renderItem();
    expect(screen.getByText(label, { exact: true })).toBeVisible();
  });

  it("本流を確認している間だけ、追従中の代わりに本流を確認中と表示する", () => {
    mocks.autoRefreshPanel.isEnabled = true;
    mocks.canAutoScroll = true;
    const Publisher = ({ isChecking }: { isChecking: boolean }) => {
      usePublishMainstreamCheck(
        "tab-a",
        "https://example.com/test/read.cgi/software/1/",
        isChecking,
      );
      return null;
    };
    renderItem();
    const publisher = render(<Publisher isChecking />);
    expect(screen.getByText("本流を確認中", { exact: true })).toBeVisible();
    expect(screen.queryByText("追従中", { exact: true })).not.toBeInTheDocument();

    publisher.rerender(<Publisher isChecking={false} />);
    expect(screen.getByText("追従中", { exact: true })).toBeVisible();

    // スレ画面が閉じたときも表示を残さない。
    publisher.rerender(<Publisher isChecking />);
    publisher.unmount();
    expect(screen.getByText("追従中", { exact: true })).toBeVisible();
  });

  it.each([
    { label: "一時停止中", isEnabled: true, isPaused: true },
    { label: "自動更新OFF", isEnabled: false, isPaused: false },
  ])("$labelなら本流を確認中と表示しない", ({ isEnabled, isPaused }) => {
    mocks.autoRefreshPanel.isEnabled = isEnabled;
    mocks.isPaused = isPaused;
    useMainstreamCheckStore.setState({
      checking: {
        [manualPauseKey("tab-a", "https://example.com/test/read.cgi/software/1/")]: true,
      },
    });
    renderItem();
    expect(screen.queryByText("本流を確認中", { exact: true })).not.toBeInTheDocument();
  });

  it("通信中だけアイコンを回し、終わったら1回転し終えてから止める", () => {
    mocks.autoRefreshPanel.isEnabled = true;
    mocks.canAutoScroll = true;
    const view = renderItem();
    const spinner = view.container.querySelector(".auto-refresh-pause__spinner")!;
    expect(spinner).not.toHaveClass("icon--spinning");

    const publisher = render(<FetchPublisher isFetching />);
    expect(spinner).toHaveClass("icon--spinning");
    finishTurn(spinner);
    expect(spinner).toHaveClass("icon--spinning");

    publisher.rerender(<FetchPublisher isFetching={false} />);
    expect(spinner).toHaveClass("icon--spinning");
    finishTurn(spinner);
    expect(spinner).not.toHaveClass("icon--spinning");
  });

  it("取得が遅いときだけ文言を出し、終わったら追従中へ戻す", () => {
    vi.useFakeTimers();
    mocks.autoRefreshPanel.isEnabled = true;
    mocks.canAutoScroll = true;
    // 本流の確認中でも、取得の遅れを優先して示す。
    useMainstreamCheckStore.setState({ checking: { [manualPauseKey("tab-a", THREAD_URL)]: true } });
    renderItem();
    const publisher = render(<FetchPublisher isFetching />);
    expect(screen.getByText("本流を確認中", { exact: true })).toBeVisible();

    act(() => {
      vi.advanceTimersByTime(1_000);
    });
    expect(screen.getByText("読み込み中", { exact: true })).toBeVisible();
    act(() => {
      vi.advanceTimersByTime(11_000);
    });
    expect(screen.getByText("応答待ち 12秒", { exact: true })).toBeVisible();
    // 読み上げ名には、毎秒変わる秒数を入れない。
    expect(
      screen.getByRole("button", { name: "スレッド自動更新: 掲示板の応答待ち（30秒間隔）" }),
    ).toBeInTheDocument();

    publisher.unmount();
    expect(screen.getByText("本流を確認中", { exact: true })).toBeVisible();
  });

  it("アクセス制限中は残り秒数を数え、明けたら元の表示へ戻す", async () => {
    vi.useFakeTimers();
    mocks.autoRefreshPanel.isEnabled = true;
    mocks.canAutoScroll = true;
    getRateLimitRemainingMs.mockResolvedValue(45_000);
    const view = renderItem();
    await act(() => vi.dynamicImportSettled());
    expect(getRateLimitRemainingMs).toHaveBeenCalledWith(THREAD_URL);
    expect(screen.getByText("制限中 あと45秒", { exact: true })).toBeVisible();

    // 要求はまだ送られていないので、取得を始めていてもアイコンは回さない。
    render(<FetchPublisher isFetching />);
    expect(view.container.querySelector(".icon--spinning")).toBeNull();

    getRateLimitRemainingMs.mockResolvedValue(0);
    await act(async () => vi.advanceTimersByTime(30_000));
    expect(screen.getByText("制限中 あと15秒", { exact: true })).toBeVisible();
    // 期限が分かっている間は、問い合わせを繰り返さない。
    expect(getRateLimitRemainingMs).toHaveBeenCalledTimes(1);

    await act(async () => vi.advanceTimersByTime(15_000));
    expect(screen.queryByText(/制限中/)).not.toBeInTheDocument();
    expect(screen.getByText("追従中", { exact: true })).toBeVisible();
  });

  it.each([
    { label: "一時停止中", isEnabled: true, isPaused: true },
    { label: "自動更新OFF", isEnabled: false, isPaused: false },
  ])("$labelなら取得の進み具合を表示せず、制限も問い合わせない", ({ isEnabled, isPaused }) => {
    vi.useFakeTimers();
    mocks.autoRefreshPanel.isEnabled = isEnabled;
    mocks.isPaused = isPaused;
    getRateLimitRemainingMs.mockResolvedValue(45_000);
    renderItem();
    render(<FetchPublisher isFetching />);
    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    expect(screen.queryByText(/読み込み中|応答待ち|制限中/)).not.toBeInTheDocument();
    expect(getRateLimitRemainingMs).not.toHaveBeenCalled();
  });

  it("次スレ待機中は自動更新のONとして示さず、待機の色と砂時計アイコンで表示する", () => {
    mocks.autoRefreshPanel.isEnabled = false;
    mocks.autoRefreshPanel.isNextThreadWaiting = true;
    mocks.canAutoScroll = true;
    const view = renderItem();
    const statusBar = view.container.querySelector(".status-bar");

    expect(statusBar).toHaveClass("status-bar--waiting");
    expect(statusBar).not.toHaveClass("status-bar--active");
    expect(screen.getByRole("button", { name: /次スレ待機中/ })).toBeInTheDocument();
    expect(view.container.querySelector(".lucide-hourglass")).toBeInTheDocument();
  });

  it.each([false, true])(
    "ポップアップの一時停止と再開では色を変えずアイコンだけ切り替える（追従=%s）",
    (canAutoScroll) => {
      mocks.autoRefreshPanel.isEnabled = true;
      mocks.canAutoScroll = canAutoScroll;
      const view = renderItem();
      const statusBar = view.container.querySelector(".status-bar");
      const appearance = canAutoScroll ? "status-bar--active" : "status-bar--default";
      expect(statusBar).toHaveClass(appearance);

      // 連続した開閉でも、追従状態に対応する色を維持する。
      for (let attempt = 0; attempt < 10; attempt++) {
        mocks.isPaused = true;
        view.rerender(
          <StatusBarProvider>
            <AutoRefreshStatusItem />
            <StatusBar />
          </StatusBarProvider>,
        );
        expect(statusBar).toHaveClass(appearance);
        const pausedButton = screen.getByRole("button", { name: /一時停止中/ });
        expect(pausedButton.querySelector(".lucide-pause")).toBeInTheDocument();
        expect(pausedButton.querySelector(".icon--spinning")).toBeNull();

        mocks.isPaused = false;
        view.rerender(
          <StatusBarProvider>
            <AutoRefreshStatusItem />
            <StatusBar />
          </StatusBarProvider>,
        );
        expect(statusBar).toHaveClass(appearance);
        const resumedButton = screen.getByRole("button", { name: /スレッド自動更新/ });
        expect(resumedButton.querySelector(".lucide-pause")).toBeNull();
        expect(
          view.container.querySelector(
            canAutoScroll ? ".auto-refresh-pause__spinner" : ".lucide-clock-3",
          ),
        ).toBeInTheDocument();
      }
    },
  );

  it("スレ一覧では一覧用の更新間隔をアイコン横に表示する", () => {
    mocks.viewPage = {
      type: "threadList",
      title: "板",
      boardUrl: "https://example.com/software/",
      boardTitle: "Software",
    };
    mocks.autoRefreshPanel = {
      panelKind: "threadList",
      isOnThread: false,
      isEnabled: false,
      isNextThreadWaiting: false,
      intervalSec: 40,
      toggle: vi.fn(),
      setIntervalSec: vi.fn(),
    };

    renderItem();

    expect(screen.getByText("40 s")).toBeInTheDocument();
  });

  it("詳細設定は既定で折りたたみ、開き直しても開閉状態を保つ", () => {
    renderItem();

    const button = screen.getByRole("button", { name: /^(スレッド|スレ一覧)自動更新:/ });
    Object.defineProperty(button, "getBoundingClientRect", {
      configurable: true,
      value: () => createRect(),
    });

    fireEvent.click(button);
    const details = screen.getByText("詳細設定").closest("details");
    expect(details).not.toHaveAttribute("open");
    // よく使う操作は折りたたみの外に置く。
    expect(screen.getByRole("slider", { name: "更新間隔" }).closest("details")).toBeNull();

    (details as HTMLDetailsElement).open = true;
    fireEvent(details as HTMLDetailsElement, new Event("toggle"));

    fireEvent.pointerDown(button);
    fireEvent.click(button);
    fireEvent.click(button);

    expect(screen.getByText("詳細設定").closest("details")).toHaveAttribute("open");
  });

  it("ミニウィンドウから自動次スレ移動を切り替えられる", () => {
    renderItem();

    const button = screen.getByRole("button", { name: /^(スレッド|スレ一覧)自動更新:/ });
    Object.defineProperty(button, "getBoundingClientRect", {
      configurable: true,
      value: () => createRect(),
    });

    fireEvent.click(button);

    const nextThreadToggle = screen
      .getByText("自動次スレ移動")
      .closest(".mini-window__toggle-row")
      ?.querySelector("button");

    expect(nextThreadToggle).not.toBeNull();
    fireEvent.click(nextThreadToggle as HTMLButtonElement);

    expect(mocks.autoNextThreadSetting.setEnabled).toHaveBeenCalledWith(true);
  });

  it("ミニウィンドウから次スレ判定を変更できる", () => {
    renderItem();

    const button = screen.getByRole("button", { name: /^(スレッド|スレ一覧)自動更新:/ });
    Object.defineProperty(button, "getBoundingClientRect", {
      configurable: true,
      value: () => createRect(),
    });

    fireEvent.click(button);
    fireEvent.change(screen.getByRole("combobox", { name: "次スレ判定" }), {
      target: { value: "aggressive" },
    });

    expect(mocks.autoNextThreadSetting.setMode).toHaveBeenCalledWith("aggressive");
  });

  it("ミニウィンドウからポップアップ表示中の一時停止を切り替えられる", () => {
    renderItem();

    const button = screen.getByRole("button", { name: /^(スレッド|スレ一覧)自動更新:/ });
    Object.defineProperty(button, "getBoundingClientRect", {
      configurable: true,
      value: () => createRect(),
    });

    fireEvent.click(button);

    const pauseToggle = screen
      .getByText("ポップアップ表示中は一時停止")
      .closest(".mini-window__toggle-row")
      ?.querySelector("button");

    expect(pauseToggle).not.toBeNull();
    expect(pauseToggle).toHaveTextContent("ON");
    fireEvent.click(pauseToggle as HTMLButtonElement);

    expect(mocks.popupAutoScrollPauseSetting.setEnabled).toHaveBeenCalledWith(false);
  });

  it("スレ一覧で自動更新間隔が有効なときはアクティブ色になる", () => {
    mocks.viewPage = {
      type: "threadList",
      title: "板",
      boardUrl: "https://example.com/software/",
      boardTitle: "Software",
    };
    mocks.autoRefreshPanel = {
      panelKind: "threadList",
      isOnThread: false,
      isEnabled: true,
      isNextThreadWaiting: false,
      intervalSec: 40,
      toggle: vi.fn(),
      setIntervalSec: vi.fn(),
    };

    const { container: rendered } = renderItem();

    const statusBar = rendered.querySelector(".status-bar");
    expect(statusBar?.className).toContain("status-bar--active");
  });

  it("スレ一覧ミニウィンドウから自動更新を切り替えられる", () => {
    mocks.viewPage = {
      type: "threadList",
      title: "板",
      boardUrl: "https://example.com/software/",
      boardTitle: "Software",
    };
    mocks.autoRefreshPanel = {
      panelKind: "threadList",
      isOnThread: false,
      isEnabled: false,
      isNextThreadWaiting: false,
      intervalSec: 40,
      toggle: vi.fn(),
      setIntervalSec: vi.fn(),
    };

    renderItem();

    const button = screen.getByRole("button", { name: /スレ一覧自動更新/ });
    Object.defineProperty(button, "getBoundingClientRect", {
      configurable: true,
      value: () => createRect(),
    });

    fireEvent.click(button);

    const toggleButton = screen
      .getByText("自動更新")
      .closest(".mini-window__toggle-row")
      ?.querySelector("button");

    expect(toggleButton).not.toBeNull();
    fireEvent.click(toggleButton as HTMLButtonElement);

    expect(mocks.autoRefreshPanel.toggle).toHaveBeenCalledTimes(1);
  });
});
