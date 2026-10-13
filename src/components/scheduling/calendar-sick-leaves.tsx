// Больничные под календарём (/qa 13.10). С того дня больничный заводят и из
// календаря, а все действия над ним жили только в карточке сотрудника: после
// сохранения к записи ничего не вело, а диспетчер с одним «Планированием»
// карточку открыть не может вовсе — завёл не тому человеку и убрать нечем,
// хотя и действие, и база ему это разрешают. Отпуск из той же формы лежит ниже
// с кнопкой удаления; больничный — здесь, с теми же действиями, что в карточке.
//
// Показываем открытые, будущие и закончившиеся за последние 30 дней: это те
// записи, которые ещё правят. Сканы и вся история — в карточке сотрудника.
// Блок видит только тот, кто больничные оформляет (hr|scheduling с правкой, не
// провайдер): остальным календарь, как и раньше, вида отсутствия не называет.
import Link from "next/link";
import { SickLeaveEndButton, SickLeaveRowActions } from "@/components/personnel/sick-leave-row-actions";
import { addIsoDays } from "@/lib/personnel/sick-certificate";
import { formatDate } from "@/lib/i18n/datetime";
import { t, type Locale } from "@/lib/i18n/messages";

export type CalendarSickLeave = { id: string; employee_id: string; starts_on: string; ends_on: string | null };

/** Записи, которые ещё правят: открытые, будущие и закончившиеся не раньше 30 дней назад. */
export function recentSickLeaves<T extends CalendarSickLeave>(leaves: T[], today: string): T[] {
  const since = addIsoDays(today, -30);
  return leaves
    .filter((l) => !l.ends_on || l.ends_on >= since)
    .sort((a, b) => b.starts_on.localeCompare(a.starts_on) || a.id.localeCompare(b.id));
}

export function CalendarSickLeaves({
  leaves,
  nameById,
  today,
  locale,
  cardAccess,
}: {
  leaves: CalendarSickLeave[];
  nameById: Map<string, string>;
  today: string;
  locale: Locale;
  /** Открыта ли смотрящему карточка сотрудника: имя — ссылкой, подсказка про сканы. */
  cardAccess: boolean;
}) {
  const rows = recentSickLeaves(leaves, today);
  return (
    <section id="sick-leaves" className="scroll-mt-20 rounded-2xl bg-card p-4 shadow-sm">
      <p className="text-sm font-semibold">{t(locale, "sickLeaves")}</p>
      <p className="mb-3 text-xs text-muted-foreground">
        {t(locale, "calendarSickHint")}
        {cardAccess ? ` ${t(locale, "calendarSickHintCard")}` : ""}
      </p>
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t(locale, "sickNone")}</p>
      ) : (
        <ul className="space-y-2">
          {rows.map((leave) => {
            const name = nameById.get(leave.employee_id) ?? "—";
            return (
              <li key={leave.id} id={`sick-${leave.id}`} className="scroll-mt-20 rounded-xl border border-border p-3 text-sm">
                <div className="flex items-center justify-between gap-2">
                  <span className="min-w-0">
                    {cardAccess ? (
                      <Link
                        href={`/employees/${leave.employee_id}?leave=${leave.id}#leave-${leave.id}`}
                        prefetch={false}
                        className="font-medium underline-offset-2 hover:underline"
                      >
                        {name}
                      </Link>
                    ) : (
                      <span className="font-medium">{name}</span>
                    )}
                    <span className="block text-xs text-muted-foreground">
                      {t(locale, "sickFrom")} {formatDate(leave.starts_on, null, locale)}{" "}
                      {leave.ends_on
                        ? `${t(locale, "sickUntil")} ${formatDate(leave.ends_on, null, locale)}`
                        : `(${t(locale, "ongoing")})`}
                    </span>
                  </span>
                  {!leave.ends_on && <SickLeaveEndButton leaveId={leave.id} employeeId={leave.employee_id} />}
                </div>
                <SickLeaveRowActions
                  // Даты в ключе: после сохранения поля пересоздаются с новыми датами.
                  key={`${leave.id}:${leave.starts_on}:${leave.ends_on ?? ""}`}
                  leave={leave}
                  employeeId={leave.employee_id}
                />
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
