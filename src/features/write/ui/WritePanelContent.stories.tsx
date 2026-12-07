import type { Meta, StoryObj } from "@storybook/react-vite";
import { isTauriAndroidBuild } from "src/app/platform/runtime";
import { AutoScrollStateProvider } from "src/features/auto-refresh/browser/use-auto-scroll-state";
import { WritePanelContent } from "src/features/write/ui/WritePanelContent";
import { StatusBar, StatusBarProvider } from "src/view/browser/components/StatusBar";
import {
  BOTTOM_PANEL_WRITE_TAB_ID,
  BottomPanelProvider,
} from "src/view/browser/hooks/use-bottom-panel";
import { PaneProvider, useTabStore } from "src/view/browser/state/tabs/use-tab-store";

import { PanelStoryEnvironment } from "../../../../.storybook/panel-story-fixtures";

const meta = {
  title: "ChLens/書き込み/書き込みパネル",
  parameters: {
    layout: "fullscreen",
    docs: {
      description: {
        component:
          "サンプルスレッドに返信する下部の書き込みパネルです。入力欄や画像添付、設定操作を確認できます。",
      },
    },
  },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

function WritePanelStory({ authScenario = false }: { authScenario?: boolean }) {
  const { paneId } = useTabStore();
  const mobile = isTauriAndroidBuild();
  return (
    <PaneProvider paneId={paneId}>
      <BottomPanelProvider
        isolated
        layout={{ isOpen: true, height: 460, activeTabId: BOTTOM_PANEL_WRITE_TAB_ID }}
      >
        <AutoScrollStateProvider>
          <div
            className="browser-shell"
            data-theme="dark"
            data-android={mobile || undefined}
            style={{ minHeight: "560px" }}
          >
            <main className="browser-shell__workspace">
              <div className="content-area" style={{ flex: 1, padding: "24px" }}>
                Storybook サンプルスレッド
                {authScenario && (
                  <button
                    type="button"
                    onClick={() =>
                      window.postMessage(
                        { type: "auth-code", code: "123456", url: "https://example.com/auth-code" },
                        "*",
                      )
                    }
                  >
                    認証が必要な応答を再現
                  </button>
                )}
              </div>
              <StatusBarProvider>
                <section
                  className={`bottom-panel${mobile ? " bottom-panel--write" : ""}`}
                  style={mobile ? undefined : { height: 460 }}
                >
                  <div className="bottom-panel__header">
                    <div className="bottom-panel__tab-strip" role="tablist">
                      <button
                        className="bottom-panel__tab bottom-panel__tab--active"
                        role="tab"
                        aria-selected="true"
                      >
                        書き込み
                      </button>
                    </div>
                  </div>
                  <div className="bottom-panel__body" role="tabpanel">
                    <WritePanelContent />
                  </div>
                </section>
                <StatusBar />
              </StatusBarProvider>
            </main>
          </div>
        </AutoScrollStateProvider>
      </BottomPanelProvider>
    </PaneProvider>
  );
}

export const Default: Story = {
  name: "標準",
  render: () => (
    <PanelStoryEnvironment>
      <WritePanelStory />
    </PanelStoryEnvironment>
  ),
};

export const Authentication: Story = {
  name: "エッヂの認証案内",
  parameters: {
    docs: {
      description: { story: "架空の認証コードとURLを使い、書き込み後の認証案内を再現します。" },
    },
  },
  render: () => (
    <PanelStoryEnvironment>
      <WritePanelStory authScenario />
    </PanelStoryEnvironment>
  ),
};
