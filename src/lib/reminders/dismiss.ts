// «Скрыть уведомление» — личная отметка участника (миграция 152).
//
// Прячем только то, что «для информации»: дни рождения приходят всем, кому
// открыты сотрудники, и человеку нужно убрать строку у себя. То, что требует
// действия (просроченный TÜV, страховка, ремонт), крестиком не прячется — иначе
// отметка станет способом не делать работу и промолчит там, где промолчать
// нельзя.
//
// Срок у отметки есть всегда: «навсегда» означало бы, что на следующий год день
// рождения коллеги молча не придёт.
import type { Reminder } from "./query";

/** Сколько дней держится отметка «скрыто». Окно дня рождения — 7 дней. */
export const DISMISS_DAYS = 60;

export type DismissalRow = { reminder_key: string; expires_on: string };

/** Крестик есть только у информационных строк. */
export function isDismissible(r: Pick<Reminder, "actionRequired">): boolean {
  return !r.actionRequired;
}

/**
 * До какой даты держать отметку. Считается от «сегодня» организации
 * (todayIn(timezone)), а не от UTC: ночью по Берлину UTC — это ещё вчера.
 */
export function dismissExpiresOn(today: string): string {
  const [y, m, d] = today.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d + DISMISS_DAYS));
  return date.toISOString().slice(0, 10);
}

/** Убрать строки, скрытые этим человеком и ещё не истёкшие. */
export function applyDismissals(
  reminders: Reminder[],
  rows: DismissalRow[],
  today: string,
): Reminder[] {
  if (rows.length === 0) return reminders;
  const hidden = new Set(
    rows.filter((row) => row.expires_on >= today).map((row) => row.reminder_key),
  );
  if (hidden.size === 0) return reminders;
  return reminders.filter((r) => !hidden.has(r.key));
}
