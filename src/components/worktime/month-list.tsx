"use client";

// Месяц «Рабочего времени» на телефоне и узком экране (до lg): список сотрудников —
// имя, часы, статус одной строкой (цвет и причина — те же, что у точки на ПК: rowStatus);
// тап — страница сотрудника за месяц, там ввод по дням, удобный пальцу (спек § 8).
// На ПК вместо списка — таблица (month-board.tsx).
import Link from "next/link";
import { useI18n } from "@/lib/i18n/context";
import {
  TONE_CLASS,
  employeeHref,
  exportDeltaMinutes,
  filterRows,
  statusSay,
  type WorktimeFilter,
} from "@/lib/worktime/board";
import { formatMinutes } from "@/lib/worktime/parse";
import type { EmployeeRowView, WorktimeMonthView } from "@/lib/worktime/view";

export function MonthList({ view, filter = "all" }: { view: WorktimeMonthView; filter?: WorktimeFilter }) {
  const { t, tf, locale } = useI18n();
  const rows = filterRows(view, filter);
  if (!rows.length) return null;
  return (
    <ul className="wt-month-list divide-y divide-border rounded-xl bg-card shadow-sm lg:hidden">
      {rows.map((r) => {
        const status = statusSay(r, locale);
        const delta = r.exportDelta ? exportDeltaMinutes(r.exportDelta, view.masked) : null;
        return (
          <li key={r.employeeId}>
            <Link
              href={employeeHref(r.employeeId, view.month)}
              prefetch={false}
              className="flex min-h-14 items-center justify-between gap-3 px-3 py-2 hover:bg-muted/50"
            >
              <span className="min-w-0">
                <span className="block truncate font-medium">{r.name}</span>
                {delta ? (
                  <span className="block text-xs text-warning">
                    {tf(delta.key, { before: formatMinutes(delta.before), after: formatMinutes(delta.after) })}
                  </span>
                ) : r.code ? (
                  <span className="block text-xs text-muted-foreground">{r.code}</span>
                ) : null}
              </span>
              <span className="shrink-0 text-right">
                <span className="block font-semibold tabular-nums">
                  {r.status === "no_records" ? "—" : formatMinutes(r.workedMinutes)}
                </span>
                <span className={`block text-xs ${TONE_CLASS[status.tone]}`}>
                  {status.params ? tf(status.key, status.params) : t(status.key)}
                </span>
              </span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

/** «Учёт не ведётся» — один список на любой ширине: дней у них нет, сетка не нужна. */
export function TrackingOffList({ view }: { view: WorktimeMonthView }) {
  const { t } = useI18n();
  if (!view.trackingOff.length) return null;
  return (
    <ul className="divide-y divide-border rounded-xl bg-card shadow-sm">
      {view.trackingOff.map((r: EmployeeRowView) => (
        <li key={r.employeeId}>
          <Link
            href={employeeHref(r.employeeId, view.month)}
            prefetch={false}
            className="flex min-h-14 items-center justify-between gap-3 px-3 py-2 hover:bg-muted/50"
          >
            <span className="min-w-0 truncate font-medium">{r.name}</span>
            <span className="shrink-0 text-right text-xs text-muted-foreground">
              {r.trackingReason?.trim() || t("wtTrackingOffNoReason")}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
