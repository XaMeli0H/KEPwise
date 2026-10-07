// src/lib/worktime/retention.ts — срок хранения учёта рабочего времени: 2 года (спек § 7.5).
//
// § 17 MiLoG требует хранить учёт не меньше двух лет, DSGVO не даёт хранить
// дольше без нужды. Месяц M хранится до конца того же месяца через два года:
// февраль 2026 — до 28.02.2028 (29.02 — в 2028 високосном), удаление — ночью
// 1 марта 2028, то есть с 1-го числа месяца M + 25. За 30 дней до этого
// человеку с правом `worktime` приходит строка в напоминаниях: «выгрузи, если
// нужны» (идёт проверка или спор).
//
// Чистая логика без базы и без «сегодня» изнутри: день приходит аргументом
// (на сервере — `todayIn(...)`, не UTC).

/** За сколько дней до удаления появляется напоминание. */
export const RETENTION_WARN_DAYS = 30;

/** Через сколько месяцев после месяца учёта он удаляется: 24 хранения + 1 до первого числа. */
const DELETE_AFTER_MONTHS = 25;

function utc(year: number, monthIndex: number, day: number): number {
  return Date.UTC(year, monthIndex, day);
}

function iso(ms: number): string {
  const d = new Date(ms);
  return `${String(d.getUTCFullYear()).padStart(4, "0")}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
}

function parseMonth(month: string): { y: number; m: number } {
  return { y: Number(month.slice(0, 4)), m: Number(month.slice(5, 7)) };
}

/** День, с которого месяц `month` («YYYY-MM») удаляется: 1-е число месяца month + 25. */
export function deleteOn(month: string): string {
  const { y, m } = parseMonth(month);
  return iso(utc(y, m - 1 + DELETE_AFTER_MONTHS, 1));
}

/** Первый день, когда в окне предупреждения: за 30 дней до удаления. */
export function warnFrom(month: string): string {
  const { y, m } = parseMonth(month);
  return iso(utc(y, m - 1 + DELETE_AFTER_MONTHS, 1) - RETENTION_WARN_DAYS * 86_400_000);
}

/**
 * Состояние месяца учёта на день `today` («YYYY-MM-DD»):
 *  — `keep`   — хранится, до предупреждения далеко;
 *  — `warn`   — в последние 30 дней, до ночи удаления;
 *  — `delete` — срок вышел, ночной обход его удалит.
 * Строки ISO-дат сравниваются как строки: формат фиксированной ширины.
 */
export function retentionStatus(month: string, today: string): "keep" | "warn" | "delete" {
  if (today >= deleteOn(month)) return "delete";
  if (today >= warnFrom(month)) return "warn";
  return "keep";
}

/**
 * Первое число самого раннего ХРАНИМОГО месяца на день `today`: всё, что раньше,
 * удаляется (`worktime_purge_expired(p_before)`). 1 марта 2028 → 1 марта 2026:
 * февраль 2026 уходит, март 2026 остаётся ещё на год.
 */
export function purgeBefore(today: string): string {
  const y = Number(today.slice(0, 4));
  const m = Number(today.slice(5, 7));
  return iso(utc(y, m - 1 - (DELETE_AFTER_MONTHS - 1), 1));
}
