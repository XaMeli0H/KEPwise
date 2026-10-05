"use client";

// Цифры месяца при наведении на столбик (владелец 05.10). График остаётся
// серверным SVG; здесь только прозрачные колонки поверх него и подсказка.
// Тексты собирает сервер (функцию через границу RSC не передать) — сюда
// приходят готовые строки и положение колонок в процентах от viewBox.
import { useState, useSyncExternalStore, type ReactNode } from "react";

export type HoverColumn = {
  /** Левый край и ширина колонки, % ширины графика. */
  left: number;
  width: number;
  text: string;
};

const noop = () => () => {};

export function TrendHover({
  columns,
  top,
  height,
  children,
}: {
  columns: HoverColumn[];
  /** Верх и высота поля графика, % высоты SVG. */
  top: number;
  height: number;
  children: ReactNode;
}) {
  const [active, setActive] = useState<number | null>(null);
  // До гидратации колонки не перехватывают мышь: без JS работает <title> в SVG.
  const hydrated = useSyncExternalStore(
    noop,
    () => true,
    () => false,
  );
  const col = active === null ? null : columns[active];
  // Подсказка не выходит за график: у стеклянной карточки (`.bg-card` в стиле
  // liquid) `content-visibility: auto`, а он обрезает всё, что торчит за край.
  // Левая половина — от левого края колонки вправо, правая — от правого влево.
  const place = !col
    ? {}
    : col.left + col.width / 2 <= 50
      ? { left: `${col.left}%`, maxWidth: `${100 - col.left}%` }
      : { right: `${100 - col.left - col.width}%`, maxWidth: `${col.left + col.width}%` };

  return (
    <div className="relative" onMouseLeave={() => setActive(null)}>
      {children}
      {columns.map((c, i) => (
        <div
          key={i}
          data-col=""
          role="img"
          aria-label={c.text}
          tabIndex={0}
          onMouseEnter={() => setActive(i)}
          onFocus={() => setActive(i)}
          onBlur={() => setActive((a) => (a === i ? null : a))}
          className={`absolute rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-accent ${active === i ? "bg-foreground/5" : ""} ${hydrated ? "" : "pointer-events-none"}`}
          style={{
            left: `${c.left}%`,
            width: `${c.width}%`,
            top: `${top}%`,
            height: `${height}%`,
          }}
        />
      ))}
      {/* Сплошной фон токеном --card, а не классом .bg-card: в стиле liquid тот полупрозрачный. */}
      {col && (
        <div
          role="tooltip"
          className="pointer-events-none absolute top-0 z-10 w-max rounded-lg border border-border bg-[var(--card)] px-2.5 py-1.5 text-xs text-foreground shadow-md"
          style={place}
        >
          {col.text}
        </div>
      )}
    </div>
  );
}
