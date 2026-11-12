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

/**
 * Все статусы, в которых машина побывала за календарный день `day` (лист
 * «Использование машин»: W, если машина в ремонте «в любой момент дня»). Статус
 * на начало дня — по последнему событию прежних дней (или `previousStatus`
 * ближайшего следующего, иначе `fallback`), плюс `newStatus` каждого события
 * этого дня. Какой день у события, решает вызывающий (`dayOf` — дата момента в
 * поясе фирмы): в UTC событие в 00:30 по Берлину попало бы во вчера.
 */
export function vehicleStatusesOnDay(
  events: StatusEvent[],
  day: string,
  dayOf: (createdAt: string) => string,
  fallback: string,
): Set<string> {
  return statusesByDay(events, dayOf, fallback)(day);
}

/**
 * То же, что `vehicleStatusesOnDay`, но для многих дней одной машины: события
 * сортируются и переводятся в день (`dayOf`) ОДИН раз, а не на каждый день.
 * `dayOf` строит дату в поясе фирмы, и при истории статусов в десятки событий на
 * полтора месяца дней это были тысячи разборов на машину (пересчёт аудита, F3).
 */
export function statusesByDay(
  events: readonly StatusEvent[],
  dayOf: (createdAt: string) => string,
  fallback: string,
): (day: string) => Set<string> {
  const sorted = [...events].sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
  const days = sorted.map((e) => dayOf(e.createdAt));
  return (day) => {
    const out = new Set<string>();
    let before = -1;
    let after = -1;
    for (let i = 0; i < days.length; i++) {
      if (days[i] < day) before = i;
      else if (after === -1) after = i;
    }
    if (before !== -1) out.add(sorted[before].newStatus);
    else out.add((after !== -1 ? sorted[after].previousStatus : null) ?? fallback);
    for (let i = 0; i < days.length; i++) if (days[i] === day) out.add(sorted[i].newStatus);
    return out;
  };
}
