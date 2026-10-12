"use client";

// Месяц двумя списками вместо `<input type="month">`: тот подписывает себя на языке
// браузера («-------- ---- г.»), а в Safari и Firefox на компьютере выбора у него нет вовсе.
// Значение — «ГГГГ-ММ»; выбран только месяц или только год — значение остаётся прежним, а
// незаполненный список подсвечен; пусто — когда оба списка «—».
import { useState } from "react";
import { useI18n } from "@/lib/i18n/context";
import { localToday } from "@/lib/i18n/local-date";

const FIELD = "min-h-11 min-w-0 rounded-xl border bg-card px-3 text-sm outline-none ring-accent/60 focus:ring-2";

export function MonthField({ id, value, onChange, disabled, "aria-label": label }: {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  "aria-label"?: string;
}) {
  const { locale } = useI18n();
  const parts = (v: string) => (/^\d{4}-\d{2}$/.test(v) ? { y: v.slice(0, 4), m: v.slice(5) } : { y: "", m: "" });
  const [draft, setDraft] = useState(() => parts(value));
  const [seen, setSeen] = useState(value);
  if (value !== seen) {
    setSeen(value);
    setDraft(parts(value));
  }

  const thisYear = Number(localToday().slice(0, 4));
  const years = Array.from({ length: 8 }, (_, i) => String(thisYear + 1 - i));
  if (draft.y && !years.includes(draft.y)) years.push(draft.y);
  const monthName = new Intl.DateTimeFormat(locale, { month: "long", timeZone: "UTC" });

  const pick = (next: { y: string; m: string }) => {
    setDraft(next);
    // Наполовину выбранное наружу не уходит: «год есть, месяца нет» сохранилось бы как
    // «пусто» и, например, обнулило бы начало аудита топлива. Пусто — только оба «—».
    if (next.y && next.m) onChange(`${next.y}-${next.m}`);
    else if (!next.y && !next.m) onChange("");
  };
  const half = Boolean(draft.y) !== Boolean(draft.m);
  const border = (filled: string) => (half && !filled ? "border-danger" : "border-border/70");

  return (
    <div className="flex gap-2">
      <select id={id} aria-label={label} value={draft.m} disabled={disabled} aria-invalid={half && !draft.m ? true : undefined}
        onChange={(e) => pick({ ...draft, m: e.target.value })} className={`${FIELD} flex-1 ${border(draft.m)}`}>
        <option value="">—</option>
        {Array.from({ length: 12 }, (_, i) => String(i + 1).padStart(2, "0")).map((m) => (
          <option key={m} value={m}>{monthName.format(new Date(Date.UTC(2026, Number(m) - 1, 1)))}</option>
        ))}
      </select>
      <select aria-label={label} value={draft.y} disabled={disabled} aria-invalid={half && !draft.y ? true : undefined}
        onChange={(e) => pick({ ...draft, y: e.target.value })} className={`${FIELD} w-28 ${border(draft.y)}`}>
        <option value="">—</option>
        {years.map((y) => <option key={y} value={y}>{y}</option>)}
      </select>
    </div>
  );
}
