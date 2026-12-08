// src/lib/fuel-audit/driven-days.ts — сколько суток отрезка машина могла ездить.
//
// Правило P («пробег не вырос», решение владельца №501 от 07.12.2026): 0 км за три недели
// подозрительны, только если всё это время машина была у водителя. KW BL 74: вернули на
// площадку 05.11, ремонт до 24.11, выдали 26.11 — 0 км правда, а находка была критичной.
// Поэтому считаем только время, когда машина закреплена за кем-то (журнал закреплений)
// и не стоит в ремонте или вне эксплуатации (история статусов).

import type { AssignmentSpan } from "@/lib/fleet/driver-at";
import { vehicleStatusAt, type StatusEvent } from "@/lib/fleet/status-at";

const MS_PER_DAY = 86_400_000;
/** Те же статусы «не на ходу», что у правила A7. */
const OFF_ROAD = new Set(["in_maintenance", "out_of_service"]);

/**
 * Сутки (дробные) внутри `[fromAt, toAt)`, когда машина была у водителя и на ходу.
 *
 * `null` — журнала закреплений у машины нет вовсе: знать, был ли водитель, не из чего,
 * и вызывающий считает весь отрезок, как до решения №501. Отрезок закрепления без
 * известного начала (`startKnown: false`, чистка 150) действует «с начала времён» —
 * так же, как в `pickVehicleDriverOnDay`.
 */
export function drivenDays(
  fromAt: string,
  toAt: string,
  spans: readonly AssignmentSpan[],
  events: readonly StatusEvent[],
  currentStatus: string,
): number | null {
  if (spans.length === 0) return null;
  const from = Date.parse(fromAt);
  const to = Date.parse(toAt);
  if (!(to > from)) return 0;

  // Границы, на которых меняется «есть водитель» или «на ходу»: внутри соседних границ
  // ответ один, и хватает проверить середину каждого куска.
  const cuts = new Set<number>([from, to]);
  const inside = (ms: number) => Number.isFinite(ms) && ms > from && ms < to;
  for (const s of spans) {
    const a = Date.parse(s.assignedAt);
    if (s.startKnown && inside(a)) cuts.add(a);
    if (s.releasedAt !== null) {
      const r = Date.parse(s.releasedAt);
      if (inside(r)) cuts.add(r);
    }
  }
  for (const e of events) {
    const c = Date.parse(e.createdAt);
    if (inside(c)) cuts.add(c);
  }
  const points = [...cuts].sort((a, b) => a - b);
  const list = [...events];

  let ms = 0;
  for (let i = 0; i + 1 < points.length; i++) {
    const a = points[i];
    const b = points[i + 1];
    const mid = a + (b - a) / 2;
    const withDriver = spans.some(
      (s) =>
        (!s.startKnown || Date.parse(s.assignedAt) <= mid) &&
        (s.releasedAt === null || Date.parse(s.releasedAt) > mid),
    );
    if (!withDriver) continue;
    if (OFF_ROAD.has(vehicleStatusAt(list, new Date(mid).toISOString(), currentStatus))) continue;
    ms += b - a;
  }
  return ms / MS_PER_DAY;
}
