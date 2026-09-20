// Статус машины на момент — общая функция. Раньше жила приватной внутри отчёта
// «Досье машины» с точностью до дня; правилу аудита топлива A7 нужна точность до
// минуты (заправка в 06:05 против события «начат ремонт» в 09:00 того же дня).
// Чистая функция: сама решает лишь порядок событий во времени, а что такое «момент» —
// день, минута или секунда — выбирает вызывающий, передавая соответствующий ISO-момент.
export type StatusEvent = { createdAt: string; previousStatus: string | null; newStatus: string };

/**
 * Статус на момент `at`: последнее событие с `createdAt <= at` — его `newStatus`
 * (момент события входит в его собственный статус, границы включительно). Если такого
 * события нет (искомый момент раньше всех событий) — статус «до» ближайшего следующего
 * события, то есть его `previousStatus`. Если и следующего события нет — либо список
 * пуст, либо у ближайшего следующего не записан `previousStatus` — берём `fallback`
 * (текущий статус машины в базе).
 */
export function vehicleStatusAt(events: StatusEvent[], at: string, fallback: string): string {
  const atMs = Date.parse(at);
  const sorted = [...events].sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
  const before = sorted.filter((e) => Date.parse(e.createdAt) <= atMs).at(-1);
  if (before) return before.newStatus;
  const after = sorted.find((e) => Date.parse(e.createdAt) > atMs);
  return after?.previousStatus ?? fallback;
}
