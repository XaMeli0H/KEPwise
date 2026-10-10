"use client";

// Сегменты как в iOS (спек Liquid Glass, Р11): дорожка и выбранная ячейка-«таблетка».
// Только ОДИНОЧНЫЙ выбор из 2–5 вариантов; множественный выбор, плитки и наборы с
// переносом строк — не сюда. Кнопки с `aria-pressed`: на нём стоят тесты экранов
// и чтение экранным диктором («нажато»).
//
// Ячейка закрашена `bg-[var(--card)]`, а не `.bg-card`: в стекле `.bg-card` —
// отдельный слой с размытием, а у ячейки размывать нечего (globals.css, 07.10).
// В тёмном цвет карточки почти равен дорожке (стенд 10.10) — там ячейка светлее,
// как в iOS.

export interface SegmentOption<T extends string> {
  value: T;
  label: string;
}

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  label,
  disabled = false,
  size = "md",
}: {
  options: readonly SegmentOption<T>[];
  value: T;
  onChange: (v: T) => void;
  /** Доступное имя группы — что выбирают. */
  label: string;
  disabled?: boolean;
  size?: "sm" | "md";
}) {
  return (
    <div role="group" aria-label={label} className="ios-segmented flex rounded-full bg-muted/80 p-1">
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            aria-pressed={on}
            disabled={disabled}
            onClick={() => !on && onChange(o.value)}
            className={`min-w-0 flex-1 truncate rounded-full px-3 transition-[background-color,box-shadow,color] duration-200 disabled:opacity-50 ${
              size === "sm" ? "min-h-8 text-xs" : "min-h-10 text-sm"
            } ${
              on
                ? "bg-[var(--card)] font-semibold text-foreground shadow-[0_1px_4px_rgba(2,6,23,0.18)] dark:bg-foreground/20"
                : "text-muted-foreground active:bg-foreground/5"
            }`}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}
