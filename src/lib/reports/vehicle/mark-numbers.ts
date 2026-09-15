// Номер метки повреждения в досье — ОДНО правило для таблицы раздела и эскиза:
// позиция метки среди всех меток её осмотра (1, 2, 3…) в порядке data.marks.
// Так же нумерует файл-отчёт осмотра. «3» на эскизе = строка «3» в таблице.
import type { DamageMarkRow } from "./data";

/** id метки → номер внутри её осмотра. Считать по НЕотфильтрованному data.marks. */
export function markNumbers(marks: Pick<DamageMarkRow, "id" | "inspection_id">[]): Map<string, number> {
  const perInspection = new Map<string, number>();
  const out = new Map<string, number>();
  for (const m of marks) {
    const n = (perInspection.get(m.inspection_id) ?? 0) + 1;
    perInspection.set(m.inspection_id, n);
    out.set(m.id, n);
  }
  return out;
}
