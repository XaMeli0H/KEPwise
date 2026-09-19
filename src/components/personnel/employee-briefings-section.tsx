// Инструктажи в карточке сотрудника: четыре обязательные темы глазами одного
// человека. Серверный компонент — здесь нет ни одного действия, только факты и
// ссылки, а значит не за чем тянуть состояние в браузер.
//
// Зачем раздел вообще: до него карточка не говорила про инструктажи ничего, и
// кадровик, оформляющий новичка, не мог узнать, что человеку провели, а что
// нет — эти сведения жили только в модуле инструктажей, ведомость за
// ведомостью.
//
// Раздел ВСЕГДА показывает все четыре строки, даже когда не проведено ни одной:
// пустой список читался бы как «всё в порядке», а по § 12 ArbSchG это ровно
// наоборот — приём без инструктажа не закрыт.
import Link from "next/link";
import { BRIEFING_PRESETS } from "@/lib/briefings/presets";
import { formatDate } from "@/lib/i18n/datetime";
import { t, type Locale } from "@/lib/i18n/messages";
import type { EmployeeBriefingRow } from "@/lib/briefings/query";

export function EmployeeBriefingsSection({
  employeeId,
  rows,
  locale,
  timezone,
  canEdit,
}: {
  employeeId: string;
  /** По строке на каждую обязательную тему, в порядке справочника. */
  rows: EmployeeBriefingRow[];
  locale: Locale;
  timezone: string | null;
  /** Право на ЗАПИСЬ в инструктажи (compliance), а не кадровое право. */
  canEdit: boolean;
}) {
  const byCategory = new Map(rows.map((r) => [r.category, r]));
  const done = rows.filter((r) => r.lastDate).length;
  // Незаконченный приём важнее кнопки «провести»: человек уже начал, и вести
  // его надо туда, где он остановился, а не заводить вторую ведомость.
  const unfinished = rows.find((r) => r.openBriefingId);

  return (
    <section className="rounded-2xl bg-card p-4 shadow-sm">
      <div className="mb-3 flex items-center justify-between gap-2">
        <p className="text-sm font-semibold">
          {t(locale, "empBriefingsTitle")}
          {done === rows.length ? <span className="text-emerald-500"> ✓</span> : null}
        </p>
        <span className="text-xs tabular-nums text-muted-foreground">
          {done}/{rows.length}
        </span>
      </div>

      <ul className="space-y-1">
        {BRIEFING_PRESETS.map((preset) => {
          const row = byCategory.get(preset.category);
          const signedOn = row?.lastDate ?? null;
          return (
            <li key={preset.category} className="flex items-start gap-2 px-2 py-2 text-sm">
              <span
                className={`mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full border text-xs ${
                  signedOn ? "border-emerald-500 bg-emerald-500 text-white" : "border-border text-transparent"
                }`}
              >
                ✓
              </span>
              <span className="min-w-0">
                <span className={signedOn ? "text-foreground" : "text-muted-foreground"}>
                  {t(locale, preset.titleKey)}
                </span>
                <span className="block text-[11px] text-muted-foreground">
                  {signedOn ? (
                    // Дата, а не только галочка: по ней видно, когда подписано,
                    // и человек сам решает, не пора ли провести заново.
                    <span className="tabular-nums">{formatDate(signedOn, timezone, locale)}</span>
                  ) : (
                    t(locale, "empBriefingNotDone")
                  )}
                  {" · "}
                  {t(
                    locale,
                    preset.recurrence === "annual" ? "briefingRecurrenceAnnual" : "briefingRecurrenceOnHire",
                  )}
                </span>
              </span>
            </li>
          );
        })}
      </ul>

      {canEdit && (unfinished || done < rows.length) && (
        <Link
          href={
            unfinished
              ? `/compliance-management/briefings/${unfinished.openBriefingId}/round`
              : `/employees/${employeeId}?add=briefing`
          }
          className="mt-3 flex min-h-11 items-center justify-center rounded-xl bg-accent px-4 text-sm font-medium text-accent-foreground"
        >
          {t(locale, unfinished ? "empBriefingContinue" : "empBriefingStart")}
        </Link>
      )}
    </section>
  );
}
