// Инструктажи в карточке сотрудника: четыре обязательные темы глазами одного
// человека. Серверный компонент — здесь нет ни одного действия, только факты и
// ссылки, а значит не за чем тянуть состояние в браузер.
//
// Зачем раздел вообще: до него карточка не говорила про инструктажи ничего, и
// кадровик, оформляющий новичка, не мог узнать, что человеку провели, а что
// нет — эти сведения жили только в модуле инструктажей, ведомость за
// ведомостью.
//
// Состояние темы приходит из `getEmployeeBriefings` и считается ТЕМ ЖЕ
// правилом, что блок долгов и напоминания. Раньше раздел считал сам, «есть ли
// подпись хоть когда-нибудь», и у годового инструктажа двухлетней давности
// показывал зелёную галочку, пока соседний экран писал «просрочен»: кадровик
// видел зелёное и уходил.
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
  archived,
}: {
  employeeId: string;
  /** По строке на каждую обязательную тему, в порядке справочника. */
  rows: EmployeeBriefingRow[];
  locale: Locale;
  timezone: string | null;
  /** Право на ЗАПИСЬ в инструктажи (compliance), а не кадровое право. */
  canEdit: boolean;
  /** Архивному инструктаж не проводят — действие откажет, кнопку не рисуем. */
  archived: boolean;
}) {
  const byCategory = new Map(rows.map((r) => [r.category, r]));
  // «Сделано» — это действующая подпись, а не любая. Истекающая тема считается
  // сделанной: срок ещё не вышел, и гнать человека проводить заново рано.
  const done = rows.filter((r) => r.state === "ok" || r.state === "due_soon").length;
  const unfinished = rows.find((r) => r.openBriefingId);
  // Тема без единой подписи — дело приёмного потока. Просроченная годовая — уже
  // не приём: её проводят обычной ведомостью, на всю должность сразу.
  const missing = rows.filter((r) => r.state === "never");
  const stale = rows.filter((r) => r.state === "overdue");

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
          const state = row?.state ?? "never";
          const signedOn = row?.lastDate ?? null;
          const good = state === "ok" || state === "due_soon";
          return (
            <li key={preset.category} className="flex items-start gap-2 px-2 py-2 text-sm">
              <span
                className={`mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full border text-xs ${
                  state === "ok"
                    ? "border-emerald-500 bg-emerald-500 text-white"
                    : state === "due_soon"
                      ? "border-warning bg-warning text-white"
                      : state === "overdue"
                        ? "border-danger bg-danger text-white"
                        : "border-border text-transparent"
                }`}
              >
                {state === "overdue" ? "!" : "✓"}
              </span>
              <span className="min-w-0">
                <span className={good ? "text-foreground" : "text-muted-foreground"}>
                  {t(locale, preset.titleKey)}
                </span>
                <span className="block text-[11px] text-muted-foreground">
                  {signedOn ? (
                    <>
                      {/* Дата, а не только отметка: по ней человек сам решает,
                          не пора ли провести заново. */}
                      <span className="tabular-nums">{formatDate(signedOn, timezone, locale)}</span>
                      {state === "overdue" && ` · ${t(locale, "empBriefingOverdue")}`}
                      {state === "due_soon" && ` · ${t(locale, "empBriefingDueSoon")}`}
                    </>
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

      {canEdit && !archived && (unfinished || missing.length > 0) && (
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

      {/* Просроченную тему приёмный поток молча пропустит — он про приём.
          Поэтому отдельная ссылка на обычное создание, а не кнопка, которая
          сделает вид, что сработала. */}
      {canEdit && !archived && stale.length > 0 && (
        <Link
          href="/compliance-management/briefings/new"
          className="mt-2 flex min-h-11 items-center justify-center rounded-xl border border-border px-4 text-sm font-medium"
        >
          {t(locale, "briefingsNew")}
        </Link>
      )}
    </section>
  );
}
