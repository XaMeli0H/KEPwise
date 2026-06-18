// src/components/scheduling/month-absence-calendar.tsx
import {
  type AbsencePeriod,
  countAbsentOnDate,
  dayAbsenceStatus,
} from "@/lib/scheduling/absence";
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
  year,
  month,
  absences,
  locale,
}: {
  year: number;
  month: number;
  absences: AbsencePeriod[];
  locale: Locale;
}) {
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

  const cells: ({ day: number; iso: string; count: number } | null)[] = [];
  for (let i = 0; i < leading; i++) cells.push(null);
  for (let d = 1; d <= daysInMonth; d++) {
    const iso = `${year}-${pad(month + 1)}-${pad(d)}`;
    cells.push({ day: d, iso, count: countAbsentOnDate(absences, iso) });
  }

  return (
    <section className="rounded-2xl bg-card p-4 shadow-sm">
      <p className="mb-3 text-sm font-semibold capitalize">{monthLabel}</p>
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
