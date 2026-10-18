"use client";

// Поле со свободным вводом и подсказками под ним (номер тура, причина Auftraggeber). Значение —
// любой текст: тур с бумаги может ещё не быть заведён. Не `<datalist>`: на iOS Safari
// его подсказки показываются нестабильно (как и в `ui/combobox`).
import { useState } from "react";
import { matchSuggestions } from "@/lib/complaints/form";

export function SuggestInput({
  value,
  onChange,
  suggestions,
  className,
  inputMode,
  placeholder,
  "aria-label": ariaLabel,
}: {
  value: string;
  onChange: (v: string) => void;
  suggestions: readonly string[];
  className: string;
  inputMode?: "text" | "numeric";
  placeholder?: string;
  "aria-label"?: string;
}) {
  const [open, setOpen] = useState(false);
  const list = open ? matchSuggestions(suggestions, value) : [];
  return (
    <div className="relative">
      <input
        type="text"
        value={value}
        inputMode={inputMode}
        placeholder={placeholder}
        aria-label={ariaLabel}
        autoComplete="off"
        onChange={(e) => {
          onChange(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        // Задержка: клик по подсказке должен успеть сработать до закрытия списка.
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        className={className}
      />
      {list.length > 0 && (
        <ul className="absolute inset-x-0 top-full z-20 mt-1 max-h-56 overflow-y-auto rounded-xl border border-border bg-card py-1 text-sm text-foreground shadow-lg">
          {list.map((s) => (
            <li key={s}>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  onChange(s);
                  setOpen(false);
                }}
                className="block min-h-10 w-full px-3 py-2 text-left hover:bg-muted"
              >
                {s}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
