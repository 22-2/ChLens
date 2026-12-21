import "./MobileContextMenu.css";

import { ArrowLeft, Check, ChevronRight, MoreVertical } from "lucide-react";
import { Dialog } from "radix-ui";
import { type ReactNode, useState } from "react";
import type { ContextMenuItem } from "src/view/browser/ui/ContextMenu";

interface Props {
  items: ContextMenuItem[];
  onClose: () => void;
  header?: ReactNode;
}

export function MobileContextMenu({ items, onClose, header }: Props) {
  const [stack, setStack] = useState<{ title: string; items: ContextMenuItem[] }[]>([]);
  // ポータルをテーマの内側に置き、端末の配色とアプリの選択色が違っても設定を反映する。
  const container = document.querySelector<HTMLElement>(".browser-shell");
  const current = stack.at(-1);
  const visibleItems = (current?.items ?? items).filter((item) => item.separator || item.label);

  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal container={container ?? undefined}>
        <Dialog.Overlay className="mobile-menu__backdrop" />
        <Dialog.Content
          className="mobile-menu"
          onEscapeKeyDown={(event) => {
            if (stack.length) {
              event.preventDefault();
              setStack((previous) => previous.slice(0, -1));
            }
          }}
        >
          <Dialog.Title className="mobile-menu__heading">
            {current ? (
              <button
                className="mobile-menu__back"
                type="button"
                onClick={() => setStack((previous) => previous.slice(0, -1))}
              >
                <ArrowLeft size={20} aria-hidden="true" />
                {current.title}
              </button>
            ) : (
              (header ?? "メニュー")
            )}
          </Dialog.Title>
          <div className="mobile-menu__items">
            {visibleItems.map((item) =>
              item.separator ? (
                <div className="mobile-menu__separator" key={item.id} />
              ) : (
                <div className="mobile-menu__row" key={item.id}>
                  <button
                    className="mobile-menu__item"
                    data-danger={item.danger || undefined}
                    type="button"
                    disabled={item.disabled}
                    onClick={() => {
                      if (item.submenu?.length) {
                        setStack((previous) => [
                          ...previous,
                          { title: item.label ?? "メニュー", items: item.submenu ?? [] },
                        ]);
                        return;
                      }
                      item.onSelect?.();
                      if (!item.keepOpen) onClose();
                    }}
                  >
                    {item.icon != null && <span className="mobile-menu__icon">{item.icon}</span>}
                    {item.labelIcon != null && (
                      <span className="mobile-menu__icon">{item.labelIcon}</span>
                    )}
                    <span className="mobile-menu__label">{item.label}</span>
                    {item.checked && <Check size={18} aria-label="選択中" />}
                    {!!item.submenu?.length && <ChevronRight size={18} aria-hidden="true" />}
                  </button>
                  {!!item.contextItems?.length && (
                    <button
                      className="mobile-menu__more"
                      type="button"
                      aria-label={`${item.label}のその他の操作`}
                      disabled={item.disabled}
                      onClick={() =>
                        setStack((previous) => [
                          ...previous,
                          { title: item.label ?? "メニュー", items: item.contextItems ?? [] },
                        ])
                      }
                    >
                      <MoreVertical size={20} aria-hidden="true" />
                    </button>
                  )}
                </div>
              ),
            )}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
