import { Check, ChevronDown } from "lucide-react";
import { useRef, useState } from "react";
import { ACCENT_COLORS, type AccentColorId } from "src/view/browser/theme-registry";
import { Popover } from "src/view/browser/ui/Popover";

interface AccentColorControlProps {
  /** 行の label から htmlFor で名前が付くよう、開くボタンへ付ける。 */
  id: string;
  value: string;
  onValueChange: (value: AccentColorId) => void;
}

/**
 * アクセント色を選ぶ部品。行には現在の色だけを出し、押すと色見本のパレットをポップアップで開く。
 * 色見本の色は themes.css の `.accent-swatch` が決めるので、実際の見た目と見本がずれない。
 */
export function AccentColorControl({ id, value, onValueChange }: AccentColorControlProps) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const current = ACCENT_COLORS.find((accent) => accent.id === value) ?? ACCENT_COLORS[0];
  // テーマトークンは `.browser-shell[data-theme]` のスコープで定義されるため、
  // body直下へPortalするとダークの値を継承できない。トリガーの祖先のシェルへ出す。
  const portalContainer = triggerRef.current?.closest<HTMLElement>(".browser-shell") ?? undefined;

  const select = (next: AccentColorId) => {
    setOpen(false);
    onValueChange(next);
  };

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <button ref={triggerRef} id={id} type="button" className="accent-color-control__trigger">
          {current.id === "default" ? null : (
            <span
              className="accent-swatch accent-color-control__swatch"
              data-accent={current.id}
              aria-hidden="true"
            />
          )}
          <span className="accent-color-control__name">{current.title}</span>
          <ChevronDown size={14} aria-hidden="true" />
        </button>
      </Popover.Trigger>
      <Popover.Portal container={portalContainer}>
        <Popover.Content
          className="accent-color-control__panel"
          align="end"
          sideOffset={4}
          collisionPadding={8}
        >
          <button
            type="button"
            className="accent-color-control__default"
            aria-pressed={value === "default"}
            onClick={() => select("default")}
          >
            {ACCENT_COLORS[0].title}
          </button>
          <div className="accent-color-control__swatches">
            {ACCENT_COLORS.map(({ id: accentId, title }) =>
              accentId === "default" ? null : (
                <button
                  key={accentId}
                  type="button"
                  className="accent-swatch accent-color-control__swatch accent-color-control__swatch--option"
                  data-accent={accentId}
                  aria-label={title}
                  aria-pressed={value === accentId}
                  title={title}
                  onClick={() => select(accentId)}
                >
                  {value === accentId ? (
                    <Check size={14} strokeWidth={3} aria-hidden="true" />
                  ) : null}
                </button>
              ),
            )}
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
