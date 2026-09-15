// Карточка сотрудника: одна лента отпусков и больничных вместо двух разрозненных.
// Серверный компонент — состояния тут нет, только чтение.
import { absenceYears, type Absence, type AbsenceKind } from "@/lib/personnel/absence-history";
import type { VacationWeek } from "@/lib/scheduling/vacation";
import { t, tFormat, type Locale } from "@/lib/i18n/messages";
import { formatDate } from "@/lib/i18n/datetime";

const KIND_KEY: Record<AbsenceKind, string> = {
  vacation: "vacation",
  unpaid: "unpaid",
  other: "otherLeave",
  sick: "sickLeave",
};

// Цвет несёт смысл: отпуск — спокойный, больничный — тревожный, за свой счёт —
// промежуточный. По ленте видно характер года, не читая подписей.
const KIND_BADGE: Record<AbsenceKind, string> = {
  vacation: "bg-success/15 text-success",
  unpaid: "bg-warning/15 text-warning",
  other: "bg-muted text-muted-foreground",
  sick: "bg-danger/15 text-danger",
};

export function AbsenceHistorySection({
  history,
  locale,
  week,
  holidays,
}: {
  history: Absence[];
  locale: Locale;
  /** Дни отпуска по настройке компании (134). */
  week?: VacationWeek;
  /** Праздники земли (148), ISO-даты — из отпуска не списываются. */
  holidays?: string[];
}) {
  const years = absenceYears(history, week, new Set(holidays));

  return (
    <section className="rounded-2xl bg-card p-4 shadow-sm">
      <p className="mb-3 text-sm font-semibold">{t(locale, "absenceHistory")}</p>
      {history.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t(locale, "absenceNone")}</p>
      ) : (
        <div className="space-y-4">
          {years.map((y) => (
            <div key={y.year}>
              <div className="mb-1.5 flex items-baseline justify-between gap-2">
                <p className="text-sm font-medium">{y.year}</p>
                {/* Отпуск и отсутствия — в буднях; больничный — календарные дни,
                    поэтому отдельной строкой, а не в общем «всего». */}
                <p className="text-xs text-muted-foreground">
                  {tFormat(locale, "absenceYearTotal", { days: y.total })}
                  {y.sick > 0 ? ` · ${tFormat(locale, "absenceYearSick", { days: y.sick })}` : ""}
                </p>
              </div>
              <ul className="space-y-1.5">
                {history
                  // Строку показываем в году её начала; итог года при этом
                  // считается с обрезкой по границе — как остаток отпуска.
                  .filter((a) => a.starts_on.startsWith(String(y.year)))
                  .map((a) => (
                    <li
                      key={a.id}
                      className="flex items-center justify-between gap-2 rounded-xl border border-border p-2 text-sm"
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <span className={`rounded-full px-2 py-0.5 text-xs ${KIND_BADGE[a.kind]}`}>
                          {t(locale, KIND_KEY[a.kind])}
                        </span>
                        <span className="truncate text-muted-foreground">
                          {a.ends_on
                            ? `${formatDate(a.starts_on, null, locale)} — ${formatDate(a.ends_on, null, locale)}`
                            : formatDate(a.starts_on, null, locale)}
                        </span>
                      </span>
                      <span className="shrink-0 text-xs text-muted-foreground">
                        {a.days == null
                          ? t(locale, "absenceOngoing")
                          : tFormat(locale, "absenceDays", { days: a.days })}
                      </span>
                    </li>
                  ))}
              </ul>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
