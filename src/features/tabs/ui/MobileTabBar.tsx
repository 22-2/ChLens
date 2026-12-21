import "./MobileTabBar.css";

import { Plus, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTabBarModel } from "src/features/tabs/browser/use-tab-bar-model";
import { TabContextMenu } from "src/features/tabs/ui/TabContextMenu";
import { PageTypeIcon } from "src/view/browser/components/PageTypeIcon";
import { getCurrentPage, type Tab } from "src/view/browser/types";

export function MobileTabBar() {
  const model = useTabBarModel();
  const selectedRef = useRef<HTMLDivElement>(null);
  const [menu, setMenu] = useState<{ tab: Tab; x: number; y: number } | null>(null);

  useEffect(() => {
    // タブを追加・切替したとき、横に隠れた選択先を見える位置へ戻す。
    selectedRef.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [model.selectedTabId]);

  return (
    <div className="mobile-tab-bar" data-toast-avoid="">
      <div className="mobile-tab-bar__list" role="tablist" aria-label="タブ">
        {model.items.map(({ tab, isActive }) => {
          const page = getCurrentPage(tab);
          return (
            <div
              ref={isActive ? selectedRef : undefined}
              className="mobile-tab-bar__item"
              data-active={isActive}
              key={tab.id}
            >
              <button
                className="mobile-tab-bar__select"
                type="button"
                role="tab"
                aria-selected={isActive}
                title={page.title}
                onClick={() => model.onSelectTab(tab.id)}
                onContextMenu={(event) => {
                  event.preventDefault();
                  setMenu({ tab, x: event.clientX, y: event.clientY });
                }}
              >
                <PageTypeIcon type={page.type} size={16} />
                <span className="mobile-tab-bar__title">{page.title}</span>
              </button>
              {isActive && !tab.pinned && (
                <button
                  className="mobile-tab-bar__close"
                  type="button"
                  aria-label="タブを閉じる"
                  onClick={() => model.onCloseTab(tab.id)}
                >
                  <X size={16} aria-hidden="true" />
                </button>
              )}
            </div>
          );
        })}
      </div>
      <button
        className="mobile-tab-bar__add"
        type="button"
        aria-label="新しいタブ"
        onClick={model.onAddTab}
      >
        <Plus size={20} aria-hidden="true" />
      </button>
      {menu && <TabContextMenu tab={menu.tab} position={menu} onClose={() => setMenu(null)} />}
    </div>
  );
}
