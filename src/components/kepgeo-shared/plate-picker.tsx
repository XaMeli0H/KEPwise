"use client";

// Госномер трекера: поле + подсказки-кнопки под ним (27.09). Раньше подсказки
// жили в <datalist>, а Safari на iPhone их почти не показывает — владелец
// вбивал номера руками. Теперь машины фирмы без трекера видны сразу, крупными
// кнопками; ввод руками остаётся (трекер ставят и до того, как машину заведут),
// а номер не из автопарка получает мягкую пометку — карта сшивает по номеру.
//
// Общий для хост-кабинета (/platform/kepgeo) и настроек фирмы (/settings/telematics).

import { useId, useState } from "react";
import { useI18n } from "@/lib/i18n/context";
import { PLATE_CHIPS_VISIBLE, matchPlates, plateMissingFromFleet, samePlate } from "@/lib/telematics/plate-picker";

export interface PlatePickerProps {
  label: string;
  value: string;
  onChange: (v: string) => void;
  /** Машины фирмы без трекера — кнопки под полем. */
  suggestions: readonly string[];
  /** Все номера автопарка фирмы; `null` — фирма неизвестна, пометку «нет в автопарке» не показываем. */
  fleetPlates: readonly string[] | null;
  placeholder?: string;
  required?: boolean;
  /** Классы поля ввода — у хост-кабинета и настроек фирмы свои размеры. */
  inputClassName: string;
  className?: string;
}

export function PlatePicker({
  label,
  value,
  onChange,
  suggestions,
  fleetPlates,
  placeholder,
  required,
  inputClassName,
  className,
}: PlatePickerProps) {
  const { t, tf } = useI18n();
  const [expanded, setExpanded] = useState(false);
  // Фильтруем только то, что человек набрал сам: поле правки открывается с
  // текущим номером, и фильтр по нему спрятал бы все подсказки разом.
  const [typed, setTyped] = useState(false);
  const inputId = useId();
  const noteId = useId();

  const matches = matchPlates(suggestions, typed ? value : "");
  const shown = expanded ? matches : matches.slice(0, PLATE_CHIPS_VISIBLE);
  const hidden = matches.length - shown.length;
  const missing = fleetPlates !== null && plateMissingFromFleet(fleetPlates, value);

  return (
    <div className={`flex min-w-0 flex-col gap-1.5 ${className ?? ""}`}>
      <label htmlFor={inputId} className="text-xs text-muted-foreground">
        {label}
      </label>
      <input
        id={inputId}
        value={value}
        onChange={(e) => {
          setTyped(true);
          onChange(e.target.value);
        }}
        placeholder={placeholder}
        autoCapitalize="characters"
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        required={required}
        aria-describedby={missing ? noteId : undefined}
        className={inputClassName}
      />
      {shown.length > 0 && (
        <div
          role="group"
          aria-label={t("kgPlatePickLabel")}
          className={`flex flex-wrap gap-1.5 ${expanded ? "max-h-64 overflow-y-auto overscroll-contain" : ""}`}
        >
          {shown.map((p) => {
            const selected = samePlate(p, value);
            return (
              <button
                key={p}
                type="button"
                aria-pressed={selected}
                onClick={() => onChange(p)}
                className={`min-h-11 rounded-full border px-3.5 text-sm font-medium tabular-nums transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
                  selected
                    ? "border-accent bg-accent text-accent-foreground"
                    : "border-border bg-card text-foreground hover:bg-muted"
                }`}
              >
                {p}
              </button>
            );
          })}
          {hidden > 0 && (
            <button
              type="button"
              aria-expanded={false}
              onClick={() => setExpanded(true)}
              className="min-h-11 rounded-full px-3 text-sm text-accent underline-offset-2 hover:underline"
            >
              {tf("kgPlatePickMore", { n: hidden })}
            </button>
          )}
          {expanded && matches.length > PLATE_CHIPS_VISIBLE && (
            <button
              type="button"
              aria-expanded
              onClick={() => setExpanded(false)}
              className="min-h-11 rounded-full px-3 text-sm text-accent underline-offset-2 hover:underline"
            >
              {t("kgPlatePickLess")}
            </button>
          )}
        </div>
      )}
      {missing && (
        <p id={noteId} role="status" className="rounded-lg border border-warning/40 bg-warning/10 px-2.5 py-1.5 text-xs text-foreground">
          {t("kgPlatePickNotInFleet")}
        </p>
      )}
    </div>
  );
}
