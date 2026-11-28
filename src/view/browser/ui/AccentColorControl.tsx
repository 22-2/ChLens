import { Check } from "lucide-react";
import { ACCENT_COLORS, type AccentColorId } from "src/view/browser/theme-registry";

interface AccentColorControlProps {
  /** 行の label では名前が付かないため、グループの名前を渡す。 */
  ariaLabel: string;
  value: string;
  onValueChange: (value: AccentColorId) => void;
}

/**
 * アクセント色を選ぶパレット。先頭の「カラースキームに合わせる」と、500番台の色見本を並べる。
 * 色見本の色は themes.css の `.accent-swatch` が決めるので、実際の見た目と見本がずれない。
 */
export function AccentColorControl({ ariaLabel, value, onValueChange }: AccentColorControlProps) {
  return (
    <div className="accent-color-control" role="group" aria-label={ariaLabel}>
      {ACCENT_COLORS.map(({ id, title }) =>
        id === "default" ? (
          <button
            key={id}
            type="button"
            className="accent-color-control__default"
            aria-pressed={value === id}
            onClick={() => onValueChange(id)}
          >
            {title}
          </button>
        ) : (
          <button
            key={id}
            type="button"
            className="accent-swatch"
            data-accent={id}
            aria-label={title}
            aria-pressed={value === id}
            title={title}
            onClick={() => onValueChange(id)}
          >
            {value === id ? <Check size={14} strokeWidth={3} aria-hidden="true" /> : null}
          </button>
        ),
      )}
    </div>
  );
}
