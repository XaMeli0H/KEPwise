// src/lib/actions/explain-error.ts — почему действие не прошло, словами.
//
// Сырой текст Postgres пользователю не показываем никогда: на любой локали он
// выглядит как «violates check constraint "employment_periods_dates"». Но и
// голое «Ошибка» никуда не годится — человек не понимает, он ли ошибся, и
// пробует то же самое ещё раз.
//
// Между этими крайностями и работает этот модуль: он узнаёт причину по коду
// ошибки базы и отдаёт ключ словаря с ОБЪЯСНЕНИЕМ. Не «что-то пошло не так», а
// «даты не сходятся: конец периода раньше начала».
//
// Без I/O: причина выводится из ответа базы, поэтому её можно проверить тестом.

/** Ответ базы в том виде, в каком его отдаёт supabase-js. */
export interface DbFailure {
  code?: string | null;
  message?: string | null;
}

/**
 * Ключ словаря с объяснением.
 *
 * `fallback` — объяснение для случая, когда причина не распознана, а вызывающий
 * знает своё место лучше: «пункт ещё используется», «карта уже выдана». Более
 * точную распознанную причину он не перебивает.
 */
export function explainDbError(error: DbFailure, fallback = "errSaveFailed"): string {
  const code = error.code ?? "";
  const text = (error.message ?? "").toLowerCase();

  // Проверка условия: даты, отрицательные числа, недопустимые сочетания. Самая
  // частая причина «я сделал всё правильно, а мне отказ» — противоречивые даты.
  if (code === "23514") return "errDatesConflict";
  if (code === "23505") return "errAlreadyExists";
  if (code === "23503") return "errLinkedRecordGone";
  if (code === "23502") return "errFieldMissing";
  // Политика доступа. Код приходит не всегда — PostgREST местами доносит только
  // текст, — а объяснение здесь важнее всего: человек должен понять, что дело в
  // правах на раздел, а не в его данных.
  if (code === "42501" || text.includes("row-level security") || text.includes("permission denied")) {
    return "errNoRightsHere";
  }

  return fallback;
}
