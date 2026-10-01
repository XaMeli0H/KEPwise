// Напоминание «остаток отпуска не вписан» (спек 2026-10-01, «Часть 1.
// Resturlaub», абзац «Перенос неизвестен») — чистый расчёт, без базы.
//
// Импорт летом 2026 завёл людей, работающих с 2018: перенос с прошлого года у
// них неизвестен, в расчёт идёт 0, и человек недосчитается дней. Чтобы январь
// не стал сюрпризом, с 1 декабря по 31 марта следующего года кадровик видит
// ОДНУ строку на всех («не вписан у N сотрудников»), а не ленту из шестидесяти
// одинаковых — тот же урок, что у приёма на работу и инструктажей. Поимённо —
// в карточках («Resturlaub aus … unbekannt»).
import type { Reminder } from "./query";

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

export function vacationBalanceReminders(input: { today: string; missing: number }): Reminder[] {
  const year = vacationReminderYear(input.today);
  if (year == null || input.missing <= 0) return [];
  const december = input.today.slice(5, 7) === "12";
  return [
    {
      key: "vacation-balance-missing",
      category: "vacation",
      title: "",
      titleKey: "remVacationBalanceMissing",
      titleParams: { count: input.missing },
      detail: "",
      // Год в подписи — тот, что видит кадровик в форме карточки. В декабре
      // поля «Resturlaub aus <этот год>» ещё нет (форма предлагает прошлый),
      // поэтому зовём вписать остаток на сегодня — перенос в следующий год из
      // него посчитается. С января — само поле «Resturlaub aus <прошлый год>».
      ...(december
        ? { detailKey: "remVacationBalanceMissingHintDec", detailParams: { year: String(year) } }
        : { detailKey: "remVacationBalanceMissingHintSpring", detailParams: { year: String(year - 1) } }),
      href: "/employees",
      severity: "yellow",
      actionRequired: true,
    },
  ];
}
