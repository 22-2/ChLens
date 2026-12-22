import path from "node:path";
import { fileURLToPath } from "node:url";

import type { StorybookConfig } from "@storybook/react-vite";

import { createChLensStorybookThreadProxy } from "./thread-proxy.ts";

const repositoryRoot = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const repositoryAliases = {
  src: path.resolve(repositoryRoot, "src"),
  packages: path.resolve(repositoryRoot, "packages"),
  "@chlen/chlib": path.resolve(repositoryRoot, "packages/chlib/src/index.ts"),
};

const config: StorybookConfig = {
  // ChLens本体のStoryだけを読み込み、削除済みの旧Liveアプリへ依存しないようにする。
  stories: ["../src/**/*.stories.@(js|jsx|mjs|ts|tsx)"],
  addons: ["@storybook/addon-docs", "@storybook/addon-a11y"],
  framework: {
    name: "@storybook/react-vite",
    options: {},
  },
  // Babel docgen は既存 .ts の型アサーションを JSX と誤解析するため、ストーリー本文の説明を使う。
  typescript: { reactDocgen: false },
  viteFinal: async (config) => {
    const configuredAliases = config.resolve?.alias;
    // 変更理由: Storybook既定設定が配列形式のaliasを返す場合もあるため、
    // オブジェクトへ展開して既存aliasを壊さず、同じ形式のまま追加する。
    const alias = Array.isArray(configuredAliases)
      ? [
          ...configuredAliases,
          ...Object.entries(repositoryAliases).map(([find, replacement]) => ({
            find,
            replacement,
          })),
        ]
      : Object.assign({}, configuredAliases, repositoryAliases);

    return {
      ...config,
      // Android用プレビューでは本体のモバイルUIを選び、通信は架空データに限定する。
      // 通常のStorybookはデスクトップ向けの既存設定を維持する。
      define:
        process.env.STORYBOOK_ANDROID === "true"
          ? {
              ...config.define,
              __CHLENS_TAURI_ANDROID_BUILD__: "true",
              __CHLENS_DEMO_BUILD__: "true",
              __CHLENS_WEB_BUILD__: "true",
              __CHLENS_WEB_BASE__: JSON.stringify("/"),
            }
          : config.define,
      plugins: [...(config.plugins ?? []), createChLensStorybookThreadProxy()],
      resolve: {
        ...config.resolve,
        alias,
      },
    };
  },
};

export default config;
