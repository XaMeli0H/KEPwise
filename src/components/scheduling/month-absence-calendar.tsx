// src/components/scheduling/month-absence-calendar.tsx
"use client";

import { useState } from "react";
import {
  type AbsencePeriod,
  absentEmployeesInRange,
  dayAbsenceStatus,
  dayCountsAsLeave,
} from "@/lib/scheduling/absence";
import type { VacationWeek } from "@/types/database";
import { useI18n } from "@/lib/i18n/context";
import type { Locale } from "@/lib/i18n/messages";
import { weekdayShortName } from "@/lib/i18n/datetime";

const STATUS_CELL: Record<"green" | "yellow" | "red", string> = {
  green: "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300",
  yellow: "bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-200",
  red: "bg-red-100 text-red-800 dark:bg-red-500/20 dark:text-red-300",
};

// Today marker — bold ring with a gap so it stays visible over any status fill.
const TODAY = "z-10 font-bold ring-2 ring-accent ring-offset-2 ring-offset-card";

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

export function MonthAbsenceCalendar({
  initialYear,
  initialMonth,
  todayIso,
  absences,
  employees,
  vacationWeek,
  holidays,
  locale,
}: {
  initialYear: number;
  initialMonth: number;
  /** Сегодня в ISO (YYYY-MM-DD), вычислено на сервере — детерминированно для гидрации. */
  todayIso: string;
  absences: AbsencePeriod[];
  employees: { id: string; full_name: string }[];
  /** Рабочая неделя фирмы: она решает, какой день списывается с отпуска. */
  vacationWeek: VacationWeek;
  /** Праздники земли (148): ISO-дата → ключ подписи. Праздник не списывается и подписан в подсказке. */
  holidays?: Record<string, string>;
  locale: Locale;
}) {
  const { t } = useI18n();
  const holidaySet = new Set(Object.keys(holidays ?? {}));
  const nameById = new Map(employees.map((e) => [e.id, e.full_name]));
  // Viewed month is client-controlled; all absences are already loaded, so prev/
  // next/today navigate instantly without a server round-trip.
  const [view, setView] = useState({ year: initialYear, month: initialMonth });
  const { year, month } = view;

  function shift(delta: number) {
    setView((v) => {
      const total = v.year * 12 + v.month + delta;
      return { year: Math.floor(total / 12), month: ((total % 12) + 12) % 12 };
    });
  }
  const isCurrent = year === initialYear && month === initialMonth;

  const daysInMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const firstDow = new Date(Date.UTC(year, month, 1)).getUTCDay();
  const leading = (firstDow + 6) % 7;

  // Капитализируем ТОЛЬКО первую букву (не CSS `capitalize`, который делал бы
  // «Июль 2026 Г.» с заглавной «Г» в суффиксе года).
  const rawMonthLabel = new Date(Date.UTC(year, month, 1)).toLocaleDateString(locale, {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
  const monthLabel = rawMonthLabel.charAt(0).toUpperCase() + rawMonthLabel.slice(1);

  // С понедельника. Свой справочник, не Intl: Safari пишет русские дни с заглавной, сервер —
  // со строчной, и календарь на iPhone перерисовывался заново (17.11).
  const weekdays = Array.from({ length: 7 }, (_, i) => weekdayShortName(i + 1, locale));

  const cells: (
    | { day: number; iso: string; count: number; names: string[]; counts: boolean; holiday: string | null }
    | null
  )[] = [];
  for (let i = 0; i < leading; i++) cells.push(null);
  for (let d = 1; d <= daysInMonth; d++) {
    const iso = `${year}-${pad(month + 1)}-${pad(d)}`;
    const ids = absentEmployeesInRange(absences, iso, iso);
    // Детерминированная сортировка по кодовым точкам: localeCompare без явной
    // локали даёт РАЗНЫЙ порядок в Node (SSR) и браузере (кириллица vs латиница),
    // из-за чего текст тултипа расходился при гидрации (React #418).
    const names = [...ids]
      .map((id) => nameById.get(id) ?? id)
      .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    cells.push({ day: d, iso, count: ids.size, names, counts: dayCountsAsLeave(iso, vacationWeek, holidaySet), holiday: holidays?.[iso] ?? null });
  }

  return (
    <section className="rounded-2xl bg-card p-4 shadow-sm">
      <div className="mb-3 flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => shift(-1)}
          aria-label="←"
          className="flex size-8 items-center justify-center rounded-lg border border-border text-muted-foreground hover:bg-muted"
        >
          ‹
        </button>
        <div className="flex items-center gap-2">
          {/* suppressHydrationWarning: toLocaleDateString может форматироваться
              чуть иначе в ICU сервера (Node) и браузера — текст безопасно расходится. */}
          <p className="text-sm font-semibold" suppressHydrationWarning>
            {monthLabel}
          </p>
          {!isCurrent && (
            <button
              type="button"
              onClick={() => setView({ year: initialYear, month: initialMonth })}
              className="rounded-lg border border-border px-2 py-0.5 text-xs text-muted-foreground hover:bg-muted"
            >
              {t("today")}
            </button>
          )}
        </div>
        <button
          type="button"
          onClick={() => shift(1)}
          aria-label="→"
          className="flex size-8 items-center justify-center rounded-lg border border-border text-muted-foreground hover:bg-muted"
        >
          ›
        </button>
      </div>
      <div className="grid grid-cols-7 gap-1 text-center text-xs">
        {weekdays.map((w) => (
          <div key={w} className="py-1 font-medium text-muted-foreground" suppressHydrationWarning>
            {w}
          </div>
        ))}
        {cells.map((c, i) =>
          c === null ? (
            <div key={`b${i}`} />
          ) : c.count === 0 ? (
            <div
              key={c.iso}
              className={`flex min-h-9 flex-col items-center justify-center rounded-lg bg-background text-muted-foreground ${
                c.iso === todayIso ? `${TODAY} text-accent` : ""
              }`}
            >
              <span>{c.day}</span>
            </div>
          ) : (
            <div
              key={c.iso}
              tabIndex={0}
              className={`group relative flex min-h-9 cursor-default flex-col items-center justify-center rounded-lg outline-none ${
                c.iso === todayIso ? TODAY : ""
              } ${c.counts ? STATUS_CELL[dayAbsenceStatus(c.count)] : "cal-weekend"}`}
            >
              <span>{c.day}</span>
              {/* Счётчик людей — только в день, который списывается: в выходной
                  работать некому, и цифра там только шумит. */}
              {c.counts && <span className="text-[10px]">{c.count}</span>}
              {/* Hover (desktop) / focus on tap (mobile) → who is absent that day.
                  Подсказка шире ячейки: у крайних столбцов она растёт внутрь
                  календаря, иначе на телефоне имена понедельника уезжают за
                  левый край экрана, а воскресенья — за правый (26.10). */}
              <div
                className={`pointer-events-none absolute bottom-full z-50 mb-1 hidden group-hover:block group-focus:block ${
                  i % 7 <= 1 ? "left-0" : i % 7 >= 5 ? "right-0" : "left-1/2 -translate-x-1/2"
                }`}
              >
                <div className="max-w-[60vw] whitespace-nowrap rounded-lg border border-border bg-card px-2.5 py-1.5 text-left shadow-lg">
                  <p className="mb-0.5 text-[10px] font-medium text-muted-foreground">
                    {c.day}.{pad(month + 1)} · {c.count}
                  </p>
                  {c.holiday && <p className="mb-0.5 text-[11px] text-foreground">{t(c.holiday)}</p>}
                  {c.names.map((n, idx) => (
                    <p key={idx} className="text-[11px] text-foreground">
                      {n}
                    </p>
                  ))}
                </div>
              </div>
            </div>
          ),
        )}
      </div>
    </section>
  );
}
