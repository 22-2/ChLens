import { ChevronRight } from "lucide-react";
import { ContextMenu as RadixContextMenu } from "radix-ui";
import type { ReactNode, RefObject } from "react";
import React, { useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { isTauriAndroidBuild } from "src/app/platform/runtime";
import { usePopupCloseBehavior } from "src/view/browser/hooks/use-popup-close-behavior";
import { useViewSurface } from "src/view/browser/hooks/use-view-surface";
import { MobileContextMenu } from "src/view/browser/ui/MobileContextMenu";
import { getEventTargetElement } from "src/view/browser/utils/dom";

export interface ContextMenuItem {
  id: string;
  label?: string;
  accessKey?: string;
  allowMultilineLabel?: boolean;
  icon?: ReactNode;
  /** `icon`（チェックの印など）の次、ラベルの前に置く、項目の意味を表すアイコン。 */
  labelIcon?: ReactNode;
  /** 関連する操作をポインター・矢印キーで開くサブメニューへまとめる。 */
  submenu?: ContextMenuItem[];
  /** 項目の右クリックで、元のメニューを残して表示する操作。 */
  contextItems?: ContextMenuItem[];
  disabled?: boolean;
  checked?: boolean;
  danger?: boolean;
  /** 設定を続けて変更できるよう、選択後もメニューを開いたままにする。 */
  keepOpen?: boolean;
  separator?: boolean;
  onSelect?: () => void;
  onAuxSelect?: (button: number) => void;
}

interface Props {
  x: number;
  y: number;
  items: ContextMenuItem[];
  onClose: () => void;
  header?: ReactNode;
  triggerRef?: RefObject<HTMLElement | null>;
  popupId?: string;
  isPopupDescendantOf?: (popupId: string, ancestorId: string) => boolean;
  onEnterFromDescendant?: () => void;
  onMouseEnter?: () => void;
  onPopupMouseDown?: () => void;
  closeDisabled?: boolean;
  zIndex?: number | string;
  enableKeyboardNavigation?: boolean;
  /**
   * trueのとき、メニューをPortalで表示中の窓のshell（または`portalContainer`）直下へ描画する。
   * transformやoverflowを持つDialog内ではposition:fixedが祖先基準になり、メニューが
   * Dialogの内側で切れて潜るため、Dialog内から開くときに指定する。
   */
  portal?: boolean;
  portalContainer?: HTMLElement | null;
}

const MenuPortal: React.FC<{
  enabled: boolean;
  container: HTMLElement;
  children: ReactNode;
}> = ({ enabled, container, children }) =>
  enabled ? (
    <RadixContextMenu.Portal container={container}>{children}</RadixContextMenu.Portal>
  ) : (
    <>{children}</>
  );

/** Radix ContextMenuを既存の座標・popup lifecycle APIへ適合させる共通wrapper。 */
export const ContextMenu: React.FC<Props> = (props) => {
  // Androidでは座標に依存せず、指で選びやすい画面下部のメニューを使う。
  if (isTauriAndroidBuild()) {
    return <MobileContextMenu items={props.items} onClose={props.onClose} header={props.header} />;
  }
  return <DesktopContextMenu {...props} />;
};

const DesktopContextMenu: React.FC<Props> = ({
  x,
  y,
  items,
  onClose,
  header,
  triggerRef,
  popupId,
  isPopupDescendantOf,
  onEnterFromDescendant,
  onMouseEnter,
  onPopupMouseDown,
  closeDisabled,
  zIndex,
  enableKeyboardNavigation = false,
  portal = false,
  portalContainer,
}) => {
  const { window: viewWindow, document: viewDocument } = useViewSurface();
  // 変更理由: Radixの既定の描画先は本窓のbodyなので、別窓で開いたサブメニューが本窓側へ出てしまう。
  // 別窓のテーマは `.browser-shell` の内側だけに効くため、表示中の窓のshellを既定にする。
  const menuContainer =
    portalContainer ??
    viewDocument.querySelector<HTMLElement>(".browser-shell") ??
    viewDocument.body;
  const menuId = useId();
  const [openSubmenus, setOpenSubmenus] = useState<string[]>([]);
  const [childMenu, setChildMenu] = useState<{
    x: number;
    y: number;
    parentId?: string;
    items: ContextMenuItem[];
  } | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const triggerElementRef = useRef<HTMLSpanElement>(null);
  const { handleAuxClickCapture, handleMouseDownCapture, handleMouseEnter, handleMouseLeave } =
    usePopupCloseBehavior({
      popupRef: menuRef,
      outsideClickIgnoreRefs: triggerRef ? [triggerRef] : undefined,
      popupId,
      isPopupDescendantOf,
      onEnterFromDescendant,
      closeDisabled,
      // コンテキストメニューは hover/mouseleave で閉じず、Radixのdismissとoutside clickだけで閉じる。
      closeOnMouseLeave: false,
      onClose,
      onPopupMouseDown,
      onPopupMouseEnter: onMouseEnter,
    });

  const visibleItems = useMemo(() => items.filter((item) => item.separator || item.label), [items]);

  function renderItems(menuItems: ContextMenuItem[], parentId?: string): ReactNode {
    return menuItems.map((item) => {
      if (item.separator) return <div key={item.id} className="context-menu__separator" />;

      const button = (
        <button
          key={item.id}
          className={`context-menu__item${item.danger ? " context-menu__item--danger" : ""}${
            item.allowMultilineLabel ? " context-menu__item--multiline" : ""
          }`}
          disabled={item.disabled}
          {...(item.checked === undefined
            ? {}
            : { role: "menuitemcheckbox", "aria-checked": item.checked })}
          title={item.label}
          onMouseDown={(event) => event.preventDefault()}
          onContextMenu={(event) => {
            if (!item.contextItems?.length || item.disabled) return;
            event.preventDefault();
            event.stopPropagation();
            setChildMenu({
              x: event.clientX,
              y: event.clientY,
              parentId,
              items: item.contextItems,
            });
          }}
          onClick={() => {
            if (item.submenu && item.submenu.length > 0) return;
            if (!item.disabled) item.onSelect?.();
            if (!item.keepOpen) onClose();
          }}
          onAuxClick={(event) => {
            // 右クリックはコンテキストメニューに渡し、中クリックだけを選択として閉じる。
            if (item.disabled || !item.onAuxSelect || event.button !== 1) return;
            event.preventDefault();
            item.onAuxSelect(event.button);
            onClose();
          }}
        >
          {item.icon && <span className="context-menu__icon">{item.icon}</span>}
          {item.labelIcon && <span className="context-menu__icon">{item.labelIcon}</span>}
          <span
            className={`context-menu__label${item.allowMultilineLabel ? " context-menu__label--multiline" : ""}`}
          >
            {item.label}
            {item.accessKey && <span aria-hidden="true"> ({item.accessKey.toUpperCase()})</span>}
          </span>
          {item.submenu && item.submenu.length > 0 && (
            <ChevronRight className="context-menu__submenu-indicator" aria-hidden="true" />
          )}
        </button>
      );

      if (item.submenu && item.submenu.length > 0) {
        return (
          <RadixContextMenu.Sub
            key={item.id}
            open={openSubmenus.includes(item.id) || childMenu?.parentId === item.id}
            onOpenChange={(open) => {
              // 子メニューへポインターが移っても履歴メニューを保持する。
              if (!open && childMenu?.parentId === item.id) return;
              setOpenSubmenus((previous) =>
                open
                  ? [...new Set([...previous, item.id])]
                  : previous.filter((id) => id !== item.id),
              );
            }}
          >
            <RadixContextMenu.SubTrigger asChild disabled={item.disabled}>
              {button}
            </RadixContextMenu.SubTrigger>
            <RadixContextMenu.Portal container={menuContainer}>
              <RadixContextMenu.SubContent asChild avoidCollisions collisionPadding={8}>
                <div
                  className="context-menu context-menu--submenu"
                  data-popup="true"
                  data-popup-id={popupId}
                  data-parent-context-menu={menuId}
                  // ダイアログやポップアップより手前に開いた親の裏へ隠れないよう、重なり順を引き継ぐ。
                  style={zIndex != null ? { zIndex } : undefined}
                >
                  {renderItems(item.submenu, item.id)}
                </div>
              </RadixContextMenu.SubContent>
            </RadixContextMenu.Portal>
          </RadixContextMenu.Sub>
        );
      }

      return enableKeyboardNavigation ? (
        <RadixContextMenu.Item
          key={item.id}
          asChild
          disabled={item.disabled}
          onSelect={(event) => {
            if (item.keepOpen) event.preventDefault();
          }}
        >
          {button}
        </RadixContextMenu.Item>
      ) : (
        button
      );
    });
  }

  const isPopupBranchTarget = (target: EventTarget | null) => {
    const targetElement = getEventTargetElement(target, viewWindow);
    // ポータル内のサブメニューも親の操作として扱い、項目のclick前に親を閉じない。
    if (
      targetElement
        ?.closest("[data-parent-context-menu]")
        ?.getAttribute("data-parent-context-menu") === menuId
    ) {
      return true;
    }
    if (!popupId || !targetElement) {
      return false;
    }

    const targetPopupId = targetElement
      .closest('[data-popup="true"]')
      ?.getAttribute("data-popup-id");
    return (
      targetPopupId === popupId ||
      (targetPopupId != null && isPopupDescendantOf?.(targetPopupId, popupId) === true)
    );
  };

  // 変更理由: トグルボタン上の押下で Radix が先に閉じると、後続の click トグルが
  // 閉じた状態を見て開き直してしまう。開閉の責務はボタン側のトグルへ寄せ、
  // mousedown 側の outsideClickIgnoreRefs と同じくトリガー上では閉じない。
  const isTriggerTarget = (target: EventTarget | null) => {
    const targetElement = getEventTargetElement(target, viewWindow);
    return (
      triggerRef?.current != null &&
      targetElement != null &&
      triggerRef.current.contains(targetElement)
    );
  };

  // Radixのvirtual anchorへ座標を渡すため、既存の「stateが生成されたら開く」契約を
  // contextmenuイベントへ変換する。これによりRadix側のfocus/dismissable layerを利用できる。
  useLayoutEffect(() => {
    const trigger = triggerElementRef.current;
    if (!trigger) {
      return;
    }

    const viewWindowWithConstructors = viewWindow as Window & typeof globalThis;
    const init = {
      bubbles: true,
      cancelable: true,
      clientX: x,
      clientY: y,
      button: 2,
    };
    // 別窓のWindowProxyでMouseEvent constructorが未公開でも、表示先Documentの
    // createEventを使えばRadixへ同じcontextmenuを渡せる。
    const contextMenuEvent =
      typeof viewWindowWithConstructors.MouseEvent === "function"
        ? new viewWindowWithConstructors.MouseEvent("contextmenu", init)
        : (() => {
            const event = viewDocument.createEvent("MouseEvent");
            event.initMouseEvent(
              "contextmenu",
              init.bubbles,
              init.cancelable,
              viewWindow,
              0,
              0,
              0,
              init.clientX,
              init.clientY,
              false,
              false,
              false,
              false,
              init.button,
              null,
            );
            return event;
          })();
    trigger.dispatchEvent(contextMenuEvent);
  }, [viewDocument, viewWindow, x, y]);

  return (
    <>
      <RadixContextMenu.Root
        modal={false}
        onOpenChange={(open) => {
          if (!open && !childMenu) {
            onClose();
          }
        }}
      >
        <RadixContextMenu.Trigger asChild>
          <span
            ref={triggerElementRef}
            data-context-menu-trigger="true"
            aria-hidden="true"
            // 座標付きの仮想イベントを親コンポーネントの背景メニューへ流さない。
            onContextMenu={(event) => event.stopPropagation()}
            style={{
              position: "fixed",
              left: x,
              top: y,
              width: 1,
              height: 1,
              opacity: 0,
              pointerEvents: "none",
            }}
          />
        </RadixContextMenu.Trigger>
        <MenuPortal enabled={portal} container={menuContainer}>
          <RadixContextMenu.Content
            asChild
            // 右端・下端で開いた場合も viewport 内へ押し戻し、共通メニュー全体で同じ挙動にする。
            avoidCollisions
            collisionPadding={8}
            onCloseAutoFocus={(event) => event.preventDefault()}
            onPointerDownOutside={(event) => {
              if (
                closeDisabled ||
                childMenu != null ||
                isPopupBranchTarget(event.target) ||
                isTriggerTarget(event.target)
              ) {
                event.preventDefault();
              }
            }}
            onInteractOutside={(event) => {
              if (
                closeDisabled ||
                childMenu != null ||
                isPopupBranchTarget(event.target) ||
                isTriggerTarget(event.target)
              ) {
                event.preventDefault();
              }
            }}
          >
            <div
              ref={menuRef}
              data-popup="true"
              data-popup-id={popupId}
              className="context-menu"
              // Content の配置は Radix が contextmenu の clientX/clientY を基準に行う。
              // ここで left/top を再設定するとクリック座標が二重に加算されるため、z-index だけ補正する。
              style={zIndex != null ? { zIndex } : undefined}
              onKeyDownCapture={(event) => {
                if (event.altKey || event.ctrlKey || event.metaKey || event.key.length !== 1)
                  return;
                const item = visibleItems.find(
                  (candidate) =>
                    !candidate.disabled &&
                    candidate.accessKey?.toLowerCase() === event.key.toLowerCase(),
                );
                if (!item) return;
                // Radix の文字検索より先にアクセスキーを処理し、クリックと同じ操作を実行する。
                event.preventDefault();
                event.stopPropagation();
                item.onSelect?.();
                onClose();
              }}
              onMouseDownCapture={handleMouseDownCapture}
              onAuxClickCapture={handleAuxClickCapture}
              onMouseEnter={handleMouseEnter}
              onMouseLeave={handleMouseLeave}
            >
              {header ? <div className="context-menu__header">{header}</div> : null}
              {renderItems(visibleItems)}
            </div>
          </RadixContextMenu.Content>
        </MenuPortal>
      </RadixContextMenu.Root>
      {childMenu && (
        <ContextMenu
          x={childMenu.x}
          y={childMenu.y}
          items={childMenu.items}
          onClose={() => setChildMenu(null)}
          portal
          portalContainer={portalContainer}
          zIndex={zIndex}
        />
      )}
    </>
  );
};
