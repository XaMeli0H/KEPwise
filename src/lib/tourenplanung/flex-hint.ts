// src/lib/tourenplanung/flex-hint.ts — подсказка «вчера ездил …» у flex-тура.
// Жила в старом «Дне»; после его замены показывается в листе постановки
// человека на тур. Чистая функция над доской и записями до недели.
import type { Board } from "./board";
import type { TourPlanEntry } from "@/types/database";

/** Кто последним ездил flex-тур до этого дня: в показанной неделе или в трёх днях до неё. */
export function lastFlexDriver(board: Board, earlier: TourPlanEntry[], tourId: string, dayIdx: number): string | null {
  const nameById = new Map(board.people.map((p) => [p.employee.id, p.employee.full_name]));
  for (let i = dayIdx - 1; i >= 0; i--) {
    const c = board.tours.find((r) => r.tour.id === tourId)?.cells[i];
    const p = c?.people.find((x) => x.kind === "flex" && !x.absent);
    if (p) return p.name;
  }
  const e = earlier.filter((x) => x.tour_id === tourId && x.kind === "flex").sort((a, b) => b.plan_date.localeCompare(a.plan_date))[0];
  return e ? nameById.get(e.employee_id) ?? null : null;
}
