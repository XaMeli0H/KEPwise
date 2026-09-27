// src/lib/import/tour-list.ts — список туров в одной ячейке файла.
//
// У водителя туров бывает несколько (якорь — водитель, тур следует за ним), а
// колонка «Тур» в файле одна. Выгрузка пишет их через запятую, разбор делит
// обратно. Без I/O — проверяется тестом.

/** «6402, 6403» → ["6402", "6403"]; повторы и пустоты выбрасываются. */
export function splitTourNumbers(cell: string | null | undefined): string[] {
  if (!cell) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of String(cell).split(/[,;\n]+/)) {
    const number = part.trim();
    if (!number) continue;
    const key = number.toUpperCase().replace(/\s+/g, "");
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(number);
  }
  return out;
}

/** Обратное действие для выгрузки: туры человека одной ячейкой, по порядку номеров. */
export function joinTourNumbers(numbers: readonly string[]): string | undefined {
  const list = [...numbers].sort((a, b) => a.localeCompare(b, "de", { numeric: true }));
  return list.length ? list.join(", ") : undefined;
}
