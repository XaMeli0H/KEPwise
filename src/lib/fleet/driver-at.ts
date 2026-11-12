// src/lib/fleet/driver-at.ts — кто отвечал за машину в этот день.
//
// Одно правило на весь продукт. Раньше оно жило внутри пересчёта находок аудита
// топлива, и это было терпимо ровно до того дня, когда тот же вопрос задал второй
// экран: «кто был на машине во время обхода». Два ответа на один вопрос — худший
// вид расхождения: оба экрана уверены, оба ссылаются на журнал закреплений, а
// человека называют разного, и спор решать нечем. Поэтому правило переехало сюда,
// а аудит топлива берёт его отсюда же.
//
// Журнал закреплений (`vehicle_assignments`) — это отрезки: `assigned_at`,
// `released_at` (пусто — «по сей день») и признак `start_known`. Признак важен:
// чистка 150 проставила отрезки «с начала времён» тем, у кого открытой строки не
// было, и у такого отрезка дата начала ничего не значит.

/** Отрезок закрепления машины за человеком, как он лежит в журнале. */
export type AssignmentSpan = {
  employeeId: string;
  assignedAt: string;
  releasedAt: string | null;
  /** `false` — закрепление «с начала времён» (чистка 150), дата начала не значит ничего. */
  startKnown: boolean;
};

/** Кто на машине в сутки и откуда это известно (см. `pickVehicleDriverOnDay`). */
export type VehicleDriverPick = {
  employeeId: string;
  /** Отрезок журнала с известным началом. */
  startKnown: boolean;
  /** Ответ «нынешний водитель машины»: журнала у машины нет вовсе. */
  fromFallback: boolean;
  /** `Date.parse(assignedAt)` при известном начале; иначе `-Infinity`. */
  rank: number;
  /**
   * `assigned_at` выбранного отрезка; у запасного ответа — null. У строки «начало не
   * записано» это момент записи строки (чистка 150), а не начало закрепления: с этого
   * момента человек на машине точно, до него — неизвестно.
   */
  assignedAt: string | null;
};

/**
 * Водитель машины за сутки `[dayFromAt, dayToAt)` вместе с подробностями отрезка.
 *
 * Отрезок подходит, когда он пересекается с этими сутками: начался до их конца и
 * не закончился до их начала. Пересечение, а не «действовал весь день»: смена
 * водителя в середине дня — обычное дело, и требовать полного покрытия значило бы
 * не назвать никого именно в тот день, когда вопрос и возникает.
 *
 * Приоритет при нескольких совпадениях (решение контролёра 14): известное начало
 * важнее неизвестного, затем — позднейшее `assigned_at`, при равенстве — меньший
 * идентификатор. Последнее не украшение: без него два прогона на одних данных
 * назвали бы разных людей, и находка аудита «плавала» бы от пересчёта к пересчёту.
 *
 * `fallback` — кого назвать, когда журнала нет вовсе (пустой список): это текущий
 * закреплённый водитель. Если же журнал есть, но на эти сутки в нём никого, ответ
 * `null` — «неизвестно» честнее подстановки нынешнего водителя в прошлое.
 *
 * Зачем `startKnown` и `fromFallback`: норма километров для курьера без тура
 * (спек § 2) опирается только на твёрдое знание «этот человек был на этой машине»;
 * запасной ответ и отрезок «с начала времён» такого знания не дают, и вызывающий
 * код должен уметь их отличить.
 */
export function pickVehicleDriverOnDay(
  spans: readonly AssignmentSpan[],
  dayFromAt: string,
  dayToAt: string,
  fallback: string | null,
): VehicleDriverPick | null {
  if (spans.length === 0) {
    return fallback === null
      ? null
      : { employeeId: fallback, startKnown: false, fromFallback: true, rank: Number.NEGATIVE_INFINITY, assignedAt: null };
  }
  const from = Date.parse(dayFromAt);
  const to = Date.parse(dayToAt);
  let best: VehicleDriverPick | null = null;
  for (const s of spans) {
    const assigned = Date.parse(s.assignedAt);
    if (s.startKnown && !(assigned < to)) continue;
    if (s.releasedAt !== null && !(Date.parse(s.releasedAt) > from)) continue;
    // Известное начало важнее неизвестного; при равенстве — по идентификатору,
    // иначе два прогона на одних данных дали бы разных водителей.
    const rank = s.startKnown ? assigned : Number.NEGATIVE_INFINITY;
    if (!best || rank > best.rank || (rank === best.rank && s.employeeId < best.employeeId)) {
      best = { employeeId: s.employeeId, startKnown: s.startKnown, fromFallback: false, rank, assignedAt: s.assignedAt };
    }
  }
  return best;
}

/**
 * Водитель машины за сутки `[dayFromAt, dayToAt)` — только имя; правила — в
 * `pickVehicleDriverOnDay`, здесь тот же ответ без подробностей.
 */
export function driverOfVehicleOnDay(
  spans: readonly AssignmentSpan[],
  dayFromAt: string,
  dayToAt: string,
  fallback: string | null,
): string | null {
  return pickVehicleDriverOnDay(spans, dayFromAt, dayToAt, fallback)?.employeeId ?? null;
}
