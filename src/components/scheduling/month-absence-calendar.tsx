// src/components/scheduling/month-absence-calendar.tsx
"use client";

import { useState } from "react";
import {
  type AbsencePeriod,
  countAbsentOnDate,
  dayAbsenceStatus,
} from "@/lib/scheduling/absence";
import { useI18n } from "@/lib/i18n/context";
import type { Locale } from "@/lib/i18n/messages";

const STATUS_CELL: Record<"green" | "yellow" | "red", string> = {
  green: "bg-emerald-50 text-emerald-700",
  yellow: "bg-amber-100 text-amber-800",
  red: "bg-red-100 text-red-800",
};

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

export function MonthAbsenceCalendar({
  initialYear,
  initialMonth,
  absences,
  locale,
}: {
  initialYear: number;
  initialMonth: number;
  absences: AbsencePeriod[];
  locale: Locale;
}) {
  const { t } = useI18n();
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

  const monthLabel = new Date(Date.UTC(year, month, 1)).toLocaleDateString(locale, {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });

  const weekdays = Array.from({ length: 7 }, (_, i) =>
    new Date(Date.UTC(2024, 0, 1 + i)).toLocaleDateString(locale, {
      weekday: "short",
      timeZone: "UTC",
    }),
  );

  const todayIso = `${initialYear}-${pad(initialMonth + 1)}-${pad(new Date().getUTCDate())}`;

  const cells: ({ day: number; iso: string; count: number } | null)[] = [];
  for (let i = 0; i < leading; i++) cells.push(null);
  for (let d = 1; d <= daysInMonth; d++) {
    const iso = `${year}-${pad(month + 1)}-${pad(d)}`;
    cells.push({ day: d, iso, count: countAbsentOnDate(absences, iso) });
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
          <p className="text-sm font-semibold capitalize">{monthLabel}</p>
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
          <div key={w} className="py-1 font-medium text-muted-foreground">
            {w}
          </div>
        ))}
        {cells.map((c, i) =>
          c === null ? (
            <div key={`b${i}`} />
          ) : (
            <div
              key={c.iso}
              className={`flex min-h-9 flex-col items-center justify-center rounded-lg ${
                c.iso === todayIso ? "ring-1 ring-accent" : ""
              } ${
                c.count === 0
                  ? "bg-background text-muted-foreground"
                  : STATUS_CELL[dayAbsenceStatus(c.count)]
              }`}
            >
              <span>{c.day}</span>
              {c.count > 0 && <span className="text-[10px]">{c.count}</span>}
            </div>
          ),
        )}
      </div>
    </section>
  );
}
