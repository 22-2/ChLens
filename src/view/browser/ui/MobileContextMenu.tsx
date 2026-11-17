import "./MobileContextMenu.css";

import { ArrowLeft, Check, ChevronRight } from "lucide-react";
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
  const current = stack.at(-1);
  const visibleItems = (current?.items ?? items).filter((item) => item.separator || item.label);

  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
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
                <button
                  className="mobile-menu__item"
                  data-danger={item.danger || undefined}
                  type="button"
                  key={item.id}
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
                    onClose();
                  }}
                >
                  {item.icon}
                  {item.labelIcon}
                  <span>{item.label}</span>
                  {item.checked && <Check size={18} aria-label="選択中" />}
                  {!!item.submenu?.length && <ChevronRight size={18} aria-hidden="true" />}
                </button>
              ),
            )}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
