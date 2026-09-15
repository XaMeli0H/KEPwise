// src/components/scheduling/year-plan-grid.tsx
// Annual leave plan as a vertical month list (mobile-first): each month shows the
// load (people / days, colour-coded) and expands to the names.
"use client";

import { useState } from "react";
import { useI18n } from "@/lib/i18n/context";
import type { Locale } from "@/lib/i18n/messages";
import { buildYearPlan } from "@/lib/scheduling/year-plan";
import type { VacationWeek } from "@/types/database";
import type { AbsencePeriod } from "@/lib/scheduling/absence";

function dotCls(count: number): string {
  if (count === 0) return "bg-border";
  if (count === 1) return "bg-success";
  if (count <= 3) return "bg-warning";
  return "bg-danger";
}

export function YearPlanGrid({
  employees,
  absences,
  locale,
  initialYear,
  todayYear,
  todayMonth,
  vacationWeek,
  holidays,
}: {
  employees: { id: string; full_name: string }[];
  absences: AbsencePeriod[];
  locale: Locale;
  /** Рабочая неделя фирмы: считаем те же дни, что списывает баланс. */
  vacationWeek: VacationWeek;
  /** Праздники земли (148), ISO-даты: считаем те же дни, что списывает баланс. */
  holidays?: string[];
  initialYear: number;
  /** Текущие год/месяц с сервера — детерминированно для гидрации (без клиентского new Date()). */
  todayYear: number;
  todayMonth: number;
}) {
  const { t } = useI18n();
  const [year, setYear] = useState(initialYear);
  const [showPast, setShowPast] = useState(false);

  const currentMonth = todayYear === year ? todayMonth : -1;
  const isPast = (m: number) =>
    year < todayYear || (year === todayYear && m < todayMonth);

  const nameById = new Map(employees.map((e) => [e.id, e.full_name]));
  const byMonth: { name: string; days: number }[][] = Array.from({ length: 12 }, () => []);
  for (const r of buildYearPlan(absences, year, vacationWeek, new Set(holidays))) {
    const name = nameById.get(r.employee_id) ?? r.employee_id;
    r.perMonth.forEach((d, m) => {
      if (d > 0) byMonth[m].push({ name, days: d });
    });
  }
  byMonth.forEach((list) => list.sort((a, b) => b.days - a.days));

  const monthName = (m: number) =>
    new Date(Date.UTC(2024, m, 1)).toLocaleDateString(locale, {
      month: "long",
      timeZone: "UTC",
    });

  const navBtn =
    "flex size-7 items-center justify-center rounded-lg border border-border text-muted-foreground hover:bg-muted";

  function renderMonth(m: number) {
    const list = byMonth[m];
    const people = list.length;
    const days = list.reduce((a, b) => a + b.days, 0);
    const isCurrent = m === currentMonth;
    const past = isPast(m);

    if (people === 0) {
      return (
        <div
          key={m}
          className={`flex items-center justify-between py-2.5 text-sm ${
            isCurrent ? "font-medium text-foreground" : "text-muted-foreground"
          }`}
        >
          <span className="flex items-center gap-2 capitalize">
            <span className={`size-2 rounded-full ${dotCls(0)}`} />
            <span suppressHydrationWarning>{monthName(m)}</span>
          </span>
          <span className="text-xs text-muted-foreground">{t("monthNoAbsences")}</span>
        </div>
      );
    }

    return (
      <details key={m} className="group py-1">
        <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 text-sm">
          <span className={`flex items-center gap-2 capitalize ${isCurrent ? "font-semibold" : "font-medium"}`}>
            <span className={`size-2 rounded-full ${dotCls(people)}`} />
            <span suppressHydrationWarning>{monthName(m)}</span>
          </span>
          <span className="flex items-center gap-2 text-xs text-muted-foreground">
            {past && (
              <span className="text-success" title={t("taken")}>
                ✓
              </span>
            )}
            {people} {t("peopleShort")} · {days} {t("daysShort")}
            <span className="transition-transform group-open:rotate-90">›</span>
          </span>
        </summary>
        <ul className="mt-1 space-y-1 pb-2 pl-4">
          {list.map((p, i) => (
            <li key={i} className="flex items-center justify-between text-sm">
              <span className="flex items-center gap-1.5">
                {p.name}
                {past && <span className="text-success" title={t("taken")}>✓</span>}
              </span>
              <span className="text-xs text-muted-foreground tabular-nums">
                {p.days} {t("daysShort")}
              </span>
            </li>
          ))}
        </ul>
      </details>
    );
  }

  const months = Array.from({ length: 12 }, (_, m) => m);
  const pastCount = months.filter(isPast).length;
  const visible = months.filter((m) => showPast || !isPast(m));

  return (
    <section className="rounded-2xl bg-card p-4 shadow-sm">
      <div className="mb-3 flex items-center justify-between">
        <p className="text-sm font-semibold">{t("yearPlan")}</p>
        <div className="flex items-center gap-2">
          <button type="button" aria-label="−" className={navBtn} onClick={() => setYear((y) => y - 1)}>
            ‹
          </button>
          <span className="text-sm font-medium tabular-nums">{year}</span>
          <button type="button" aria-label="+" className={navBtn} onClick={() => setYear((y) => y + 1)}>
            ›
          </button>
        </div>
      </div>

      <div className="divide-y divide-border">
        {pastCount > 0 && (
          <button
            type="button"
            onClick={() => setShowPast((v) => !v)}
            className="flex w-full items-center justify-between py-2.5 text-sm text-muted-foreground hover:text-foreground"
          >
            <span>{showPast ? t("hide") : `${t("pastMonths")} (${pastCount})`}</span>
            <span className={`transition-transform ${showPast ? "rotate-90" : ""}`}>›</span>
          </button>
        )}
        {visible.map(renderMonth)}
      </div>
    </section>
  );
}
