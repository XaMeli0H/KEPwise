// Инструктажи в карточке сотрудника: обязательные темы ЕГО должности глазами
// одного человека (четыре общие, у водителя ещё тема 8 — `mandatoryFor`). Серверный компонент — здесь нет ни одного действия, только факты и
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
// Раздел ВСЕГДА показывает все положенные строки, даже когда не проведено ни одной:
// пустой список читался бы как «всё в порядке», а по § 12 ArbSchG это ровно
// наоборот — приём без инструктажа не закрыт.
import Link from "next/link";
import { isHiringTopic, presetFor } from "@/lib/briefings/presets";
import { formatDate } from "@/lib/i18n/datetime";
import { t, type Locale } from "@/lib/i18n/messages";
import type { EmployeeBriefingRow } from "@/lib/briefings/query";
import { BRIEFING_CATEGORY_KEY } from "@/lib/briefings/labels";
import { employeeRowView, type EmployeeRowTone } from "@/lib/briefings/employee-row";

// Цвета — те же, что у карты покрытия: зелёный «действует», жёлтый «скоро»,
// красный «надо сейчас», серый — тема 8 в первый год, срок ещё далеко (DT5).
const MARK: Record<EmployeeRowTone, string> = {
  ok: "border-emerald-500 bg-emerald-500 text-white",
  soon: "border-warning bg-warning text-white",
  bad: "border-danger bg-danger text-white",
  calm: "border-border text-muted-foreground",
};

export function EmployeeBriefingsSection({
  employeeId,
  rows,
  locale,
  timezone,
  canEdit,
  archived,
}: {
  employeeId: string;
  /** По строке на каждую положенную ему тему (`mandatoryFor`), в порядке справочника. */
  rows: EmployeeBriefingRow[];
  locale: Locale;
  timezone: string | null;
  /** Право на ЗАПИСЬ в инструктажи (compliance), а не кадровое право. */
  canEdit: boolean;
  /** Архивному инструктаж не проводят — действие откажет, кнопку не рисуем. */
  archived: boolean;
}) {
  // «Сделано» — это действующая подпись, а не любая. Истекающая тема считается
  // сделанной: срок ещё не вышел, и гнать человека проводить заново рано. Тема 8
  // в отсрочке (жёлтая без подписи) сделанной НЕ считается — подписи нет.
  // Подпись под бланком другой должности (DT3) сделанной не считается.
  const done = rows.filter((r) => employeeRowView(r).counted).length;
  const unfinished = rows.find((r) => r.openBriefingId);
  // Тема приёма без единой подписи — дело приёмного потока. Просроченная годовая
  // и тема 8 без подписи — уже не приём: их проводят обычной ведомостью.
  const missing = rows.filter((r) => r.state === "never" && isHiringTopic(r.category));
  const stale = rows.filter((r) => r.state === "overdue" || (!r.lastDate && !isHiringTopic(r.category)));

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
        {rows.map((row) => {
          const preset = presetFor(row.category);
          const view = employeeRowView(row);
          // Дата подписи — в поясе фирмы; «провести до» — календарный день (UTC).
          const dateText = view.date
            ? formatDate(view.date, view.labelKey === "briefingFirstDue" ? "UTC" : timezone, locale)
            : null;
          return (
            <li key={row.category} className="flex items-start gap-2 px-2 py-2 text-sm">
              <span
                className={`mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full border text-xs ${MARK[view.tone]}`}
              >
                {view.tone === "ok" || (view.tone === "soon" && view.counted) ? "✓" : view.tone === "calm" ? "" : "!"}
              </span>
              <span className="min-w-0">
                {/* Название темы — то же, что на карточках групп (решение 28.09). */}
                <span className={view.counted ? "text-foreground" : "text-muted-foreground"}>
                  {t(locale, BRIEFING_CATEGORY_KEY[row.category])}
                </span>
                <span className="block text-[11px] text-muted-foreground">
                  {view.labelKey === "briefingFirstDue" ? (
                    <>
                      {t(locale, "briefingFirstDue")}{" "}
                      {dateText && <span className="tabular-nums">{dateText}</span>}
                    </>
                  ) : (
                    <>
                      {/* Дата, а не только отметка: по ней человек сам решает,
                          не пора ли провести заново. */}
                      {dateText && <span className="tabular-nums">{dateText}</span>}
                      {view.labelKey && `${dateText ? " · " : ""}${t(locale, view.labelKey)}`}
                    </>
                  )}
                  {" · "}
                  {t(
                    locale,
                    preset?.recurrence === "on_hire" ? "briefingRecurrenceOnHire" : "briefingRecurrenceAnnual",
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
          сделает вид, что сработала. Ведёт сразу на тему и на этого человека:
          мастер откроется в режиме «Сотрудники» с ним одним (28.09, § 4.5). */}
      {canEdit && !archived && stale.length > 0 && (
        <Link
          prefetch={false}
          href={`/compliance-management/briefings/new?category=${stale[0].category}&employee=${employeeId}`}
          className="mt-2 flex min-h-11 items-center justify-center rounded-xl border border-border px-4 text-sm font-medium"
        >
          {t(locale, "briefingsNew")}
        </Link>
      )}
    </section>
  );
}
