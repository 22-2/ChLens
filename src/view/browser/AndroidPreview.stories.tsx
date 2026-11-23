import type { Meta, StoryObj } from "@storybook/react-vite";
import { useEffect, useState } from "react";
import { createLogger } from "src/app/logger";
import { registerArchiveReplayCommands } from "src/features/archive-replay/browser/register-archive-replay-commands";
import { registerAutoRefreshCommands } from "src/features/auto-refresh/browser/register-auto-refresh-commands";
import { registerBookmarkCommands } from "src/features/bookmark/browser/register-bookmark-commands";
import { registerCommentOverlayCommands } from "src/features/comment-overlay/browser/register-comment-overlay-commands";
import { registerFilterCommands } from "src/features/filter/browser/register-filter-commands";
import { registerMediaCommands } from "src/features/media/browser/register-media-commands";
import { registerNextThreadCommands } from "src/features/next-thread/browser/register-next-thread-commands";
import { registerSimilarImageNg } from "src/features/ng/browser/register-similar-image-ng";
import { container } from "src/service-container";
import { configInstance } from "src/service-container/config-instance";
import type { IConfig, IMessage } from "src/service-container/interfaces";
import { setupContainer } from "src/service-container/setup";
import { setupBrowserViewServices } from "src/service-container/setup-browser-view";
import { BrowserApp } from "src/view/browser/App";
import {
  browserCommandRegistry,
  registerCoreCommands,
} from "src/view/browser/commands/browser-commands";
import {
  createExtensionOwner,
  type ExtensionOwner,
} from "src/view/browser/extension/extension-api";
import { registerBuiltInPageTypes } from "src/view/browser/shell/register-built-in-page-types";
import { setBrowserSessionJson } from "src/view/browser/state/tabs/browser-session-storage";
import type { Page } from "src/view/browser/types";

const home: Page = { type: "home", title: "ホーム" };
const logger = createLogger("storybook/android-preview");
const board: Page = {
  type: "threadList",
  title: "デモ掲示板",
  boardTitle: "デモ掲示板",
  boardUrl: "https://example.com/demo/",
};
const thread: Page = {
  type: "thread",
  title: "【デモ】はじめてのスレッド",
  threadUrl: "https://example.com/test/read.cgi/demo/1700000001/",
};

let registered = false;
let appServices: { config: IConfig; message: IMessage } | undefined;
function registerAppExtensions() {
  if (registered) return;
  const owners = new Map<string, ExtensionOwner>();
  const getApi = (id: string) => {
    let owner = owners.get(id);
    if (!owner) {
      owner = createExtensionOwner(id, browserCommandRegistry);
      owners.set(id, owner);
    }
    return owner.api;
  };
  registerBuiltInPageTypes(getApi);
  registerCoreCommands(getApi("core"));
  registerFilterCommands(getApi("filter"));
  registerMediaCommands(getApi("media"));
  registerSimilarImageNg(getApi("ng"));
  registerBookmarkCommands(getApi("bookmark"));
  registerAutoRefreshCommands(getApi("auto-refresh"));
  registerNextThreadCommands(getApi("next-thread"));
  registerArchiveReplayCommands(getApi("archive-replay"));
  registerCommentOverlayCommands(getApi("comment-overlay"));
  registered = true;
}

function AndroidPreview({ page, theme }: { page: Page; theme: string }) {
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const previousConfig = container.config;
    const previousMessage = container.message;
    setReady(false);
    setError(null);
    // 本体と同じサービスとページ登録を使い、実際の画面構成や操作を確認する。
    configInstance.ready(() => {
      void (async () => {
        if (cancelled) return;
        if (appServices) {
          container.config = appServices.config;
          container.message = appServices.message;
        } else {
          setupContainer();
          setupBrowserViewServices();
          appServices = { config: container.config, message: container.message };
        }
        registerAppExtensions();
        const history = page.type === "home" ? [home] : [home, page];
        const tab = {
          id: "android-preview-tab",
          history,
          currentIndex: history.length - 1,
          pinned: false,
        };
        // Story切り替え時に前の操作状態を復元せず、指定した画面から始める。
        await setBrowserSessionJson(JSON.stringify({ tabs: [tab], activeTabId: tab.id }));
        if (!cancelled) setReady(true);
      })().catch((cause: unknown) => {
        logger.error("Androidプレビューの初期化に失敗しました", cause);
        if (!cancelled)
          setError("プレビューの初期化に失敗しました。コンソールを確認してください。");
      });
    });
    return () => {
      cancelled = true;
      container.config = previousConfig;
      container.message = previousMessage;
    };
  }, [page]);

  useEffect(() => {
    if (!ready) return;
    void Promise.resolve(
      container.config.set("theme_id", theme === "dark" ? "dark" : "light"),
    ).catch((cause: unknown) => logger.error("プレビューのテーマを変更できませんでした", cause));
  }, [ready, theme]);

  if (error) return <p>{error}</p>;
  if (!ready) return <p>プレビューを準備しています…</p>;
  return <BrowserApp />;
}

const meta = {
  title: "ChLens/Androidプレビュー",
  parameters: {
    layout: "fullscreen",
    docs: {
      description: {
        component:
          "アプリ本体を架空データで表示します。AndroidのWebViewやネイティブ機能は再現しません。",
      },
    },
  },
  render: (args, context) => <AndroidPreview page={args.page} theme={context.globals.theme} />,
} satisfies Meta<{ page: Page }>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Home: Story = { name: "ホーム", args: { page: home } };
export const Board: Story = { name: "スレッド一覧", args: { page: board } };
export const Thread: Story = { name: "スレッド", args: { page: thread } };
export const Settings: Story = {
  name: "設定",
  args: { page: { type: "settings", title: "設定" } },
};
