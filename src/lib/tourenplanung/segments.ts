// src/lib/tourenplanung/segments.ts — полоски: соседние одинаковые клетки
// сливаются в один отрезок («Пн–Ср Wulff», «Чт–Сб Deutzer»), чтобы вся
// неделя читалась без свайпа. Одинаковость — по виду клетки и составу людей.
import type { PersonCell, TourCell } from "./board";

export interface Segment<T> {
  from: number;
  /** Число дней в отрезке. */
  span: number;
  cell: T;
}

export function tourSegments(cells: TourCell[]): Segment<TourCell>[] {
  return merge(cells, (c) => `${c.kind}|${c.people.map((p) => `${p.employee_id}:${p.absent ? "a" : ""}${p.gone ? "g" : ""}`).sort().join(",")}|${c.interns.map((i) => i.employee_id).sort().join(",")}`);
}

export function personSegments(cells: PersonCell[]): Segment<PersonCell>[] {
  return merge(cells, (c) => `${c.kind}|${c.tours.map((t) => t.tour_id).sort().join(",")}|${c.with?.employee_id ?? ""}`);
}

function merge<T>(cells: T[], key: (c: T) => string): Segment<T>[] {
  const out: Segment<T>[] = [];
  for (let i = 0; i < cells.length; i++) {
    const last = out[out.length - 1];
    if (last && key(last.cell) === key(cells[i])) last.span++;
    else out.push({ from: i, span: 1, cell: cells[i] });
  }
  return out;
}
