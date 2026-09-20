// Увольнение «через две недели»: человек ещё работает, но уже уходит.
//
// Решение владельца 20.09: дату увольнения ставят не днём в день, а на две
// недели вперёд. До неё человек обязан оставаться в списке и в расчётах — у
// него на руках машина, тур и топливная карта, и он на них ездит до последнего
// дня. Архив наступает сам, когда день настал.
//
// Правило вынесено сюда чистой функцией: по нему решают и действие увольнения
// (архивировать сейчас или отложить), и ночной проход (кого пора убрать). Два
// места с одинаковым «сегодня» неизбежно разошлись бы.
export type DismissalMode = "archive_now" | "scheduled";

/**
 * Что делать с увольнением на дату `employedUntil`, если сегодня `today`.
 *
 * Обе даты — календарные (YYYY-MM-DD) в поясе фирмы: сравнение строк совпадает
 * с календарём, а UTC-полночь дала бы «вчера» до двух ночи по Берлину.
 *
 * Последний рабочий день включительно: уволенный «по 30.09» тридцатого ещё
 * работает и уходит в архив первого. Иначе человек исчезал бы из списка в свою
 * последнюю смену — с машиной и картой на руках.
 */
export function dismissalMode(employedUntil: string | null | undefined, today: string): DismissalMode {
  if (!employedUntil) return "archive_now";
  return employedUntil > today ? "scheduled" : "archive_now";
}

/** Назначен ли уход на будущее — для пометки в списке и в карточке. */
export function isLeavingSoon(
  employee: { archived_at?: string | null; employed_until?: string | null },
  today: string,
): boolean {
  if (employee.archived_at) return false;
  return dismissalMode(employee.employed_until, today) === "scheduled";
}
