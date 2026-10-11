// Статус машины держит открытый ремонт (триггер 248, спек 2026-10-11 § 3.7): любой UPDATE
// vehicles.status молча приводится к ремонтному. Писатель статуса, который потом что-то
// записывает или сообщает («готово», событие истории), обязан сверить ответ базы с тем, что
// просил, — иначе история получит переход, которого не было.
//
// Чистая функция, без обращений к базе: вызывают после `update(...).select("status")`.

/** true — статус просили сменить, но база оставила другой (его держит ремонт). */
export function statusWasHeld(requested: string | null | undefined, actual: unknown): boolean {
  if (!requested) return false;
  if (typeof actual !== "string") return false;
  return actual !== requested;
}
