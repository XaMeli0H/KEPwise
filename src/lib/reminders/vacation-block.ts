// Напоминание «остаток отпуска не вписан» (спек 2026-10-01, «Часть 1.
// Resturlaub», абзац «Перенос неизвестен») — чистый расчёт, без базы.
//
// Импорт летом 2026 завёл людей, работающих с 2018: перенос с прошлого года у
// них неизвестен, в расчёт идёт 0, и человек недосчитается дней. Чтобы январь
// не стал сюрпризом, с 1 декабря по 31 марта следующего года кадровик видит
// ОДНУ строку на всех («не вписан у N сотрудников»), а не ленту из шестидесяти
// одинаковых — тот же урок, что у приёма на работу и инструктажей. Имена — в
// подписи строки; подробно — в карточках («Resturlaub aus … unbekannt»).
import type { Reminder } from "./query";
import { needsBalanceEntry, vacationYearBalance, type VacationLedgerInput } from "@/lib/scheduling/vacation-ledger";

/**
 * За какой год спрашиваем перенос: в декабре — за следующий (перенос в него
 * ещё впереди, и вписать его надо до января), с января по март — за текущий.
 * Вне окна — null: строки нет и считать незачем.
 */
export function vacationReminderYear(today: string): number | null {
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7));
  if (month === 12) return year + 1;
  if (month >= 1 && month <= 3) return year;
  return null;
}

/** Сколько имён показать в подписи, остальные — «и ещё N». */
export const VACATION_REMINDER_NAMES = 8;

export interface VacationMissingPerson {
  id: string;
  name: string;
}

/**
 * Кого звать вписать остаток за `vacationYear` (год из vacationReminderYear):
 *   — перенос в этот год неизвестен (carryUnknown гроссбуха);
 *   — или год — год заведения, а работает человек раньше, и «Stand bei
 *     Übernahme» не вписан (needsBalanceEntry, /qa 01.10, пункт A). Перенос
 *     в год заведения гроссбух считает 0 и неизвестным не помечает, поэтому
 *     без этого импорт в январе выпадал из напоминания до декабря.
 * В декабре (год — следующий) такие люди уже попадают через carryUnknown
 * следующего года; человек в списке один раз в любом случае.
 */
export function vacationMissingPeople(
  ledgers: ReadonlyMap<string, VacationLedgerInput>,
  names: ReadonlyMap<string, string>,
  vacationYear: number,
): VacationMissingPerson[] {
  const missing: VacationMissingPerson[] = [];
  for (const [id, input] of ledgers) {
    if (vacationYearBalance(input, vacationYear)?.carryUnknown || needsBalanceEntry(input, vacationYear)) {
      missing.push({ id, name: names.get(id) ?? "" });
    }
  }
  return missing;
}

/**
 * Строка ОДНА на всех, но адресная: в подписи — кого именно вписать (до восьми
 * имён, дальше «и ещё N»), а один человек ведёт прямо в свою карточку. Без
 * имён кадровик видел «Mitarbeitende: 3» и шёл перебирать шестьдесят карточек.
 */
export function vacationBalanceReminders(input: { today: string; missing: readonly VacationMissingPerson[] }): Reminder[] {
  const year = vacationReminderYear(input.today);
  const count = input.missing.length;
  if (year == null || count === 0) return [];
  const december = input.today.slice(5, 7) === "12";
  const sorted = [...input.missing].sort((a, b) => a.name.localeCompare(b.name, "de"));
  const shown = sorted
    .slice(0, VACATION_REMINDER_NAMES)
    .map((p) => p.name)
    .join(", ");
  const rest = count - VACATION_REMINDER_NAMES;
  return [
    {
      key: "vacation-balance-missing",
      category: "vacation",
      title: "",
      titleKey: "remVacationBalanceMissing",
      titleParams: { count },
      detail: "",
      detailKey: "remVacationBalanceMissingDetail",
      detailParams: {
        names: rest > 0 ? { key: "remVacationBalanceMissingMore", params: { names: shown, count: rest } } : shown,
        // Год в подписи — тот, что видит кадровик в форме карточки. В декабре
        // поля «Resturlaub aus <этот год>» ещё нет (форма предлагает прошлый),
        // поэтому зовём вписать остаток на сегодня — перенос в следующий год из
        // него посчитается. С января — само поле «Resturlaub aus <прошлый год>».
        hint: december
          ? { key: "remVacationBalanceMissingHintDec", params: { year: String(year) } }
          : { key: "remVacationBalanceMissingHintSpring", params: { year: String(year - 1) } },
      },
      href: count === 1 ? `/employees/${sorted[0].id}` : "/employees",
      severity: "yellow",
      actionRequired: true,
    },
  ];
}
