// src/components/scheduling/year-plan-grid.tsx
"use client";

import { useState } from "react";
import { useI18n } from "@/lib/i18n/context";
import type { Locale } from "@/lib/i18n/messages";
import { buildYearPlan } from "@/lib/scheduling/year-plan";
import type { AbsencePeriod } from "@/lib/scheduling/absence";

function cellCls(n: number): string {
  if (n === 0) return "text-muted-foreground";
  if (n <= 3) return "bg-accent/15 text-accent";
  if (n <= 10) return "bg-accent/30 text-accent";
  return "bg-accent/60 text-accent-foreground";
}

export function YearPlanGrid({
  employees,
  absences,
  locale,
  initialYear,
}: {
  employees: { id: string; full_name: string }[];
  absences: AbsencePeriod[];
  locale: Locale;
  initialYear: number;
}) {
  const { t } = useI18n();
  const [year, setYear] = useState(initialYear);

  const nameById = new Map(employees.map((e) => [e.id, e.full_name]));
  const rows = buildYearPlan(absences, year)
    .map((r) => ({ ...r, name: nameById.get(r.employee_id) ?? r.employee_id }))
    .sort((a, b) => a.name.localeCompare(b.name));

  const months = Array.from({ length: 12 }, (_, m) =>
    new Date(Date.UTC(2024, m, 1)).toLocaleDateString(locale, {
      month: "short",
      timeZone: "UTC",
    }),
  );

  const navBtn =
    "flex size-7 items-center justify-center rounded-lg border border-border text-muted-foreground hover:bg-muted";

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

      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("noLeaves")}</p>
      ) : (
        <div className="no-scrollbar overflow-x-auto">
          <table className="border-separate border-spacing-1 text-center text-[10px]">
            <thead>
              <tr className="text-muted-foreground">
                <th className="sticky left-0 bg-card" />
                {months.map((m, i) => (
                  <th key={i} className="font-medium capitalize">
                    {m}
                  </th>
                ))}
                <th className="pl-1 font-medium">{t("exportTotal")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.employee_id}>
                  <td className="sticky left-0 bg-card pr-2 text-left text-xs whitespace-nowrap">
                    {r.name}
                  </td>
                  {r.perMonth.map((n, i) => (
                    <td
                      key={i}
                      className={`h-6 w-6 rounded ${cellCls(n)}`}
                    >
                      {n || ""}
                    </td>
                  ))}
                  <td className="pl-1 text-xs font-semibold tabular-nums">{r.total}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
