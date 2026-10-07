// src/lib/worktime/gross-apply.ts — какие строки вставки брутто писать (§ 6.4 спека).
// Чистая функция, без I/O. Действие applyGrossPaste пишет только изменившиеся суммы:
// та же сумма — «без изменений», а не «записано» (функция 232 на неё ничего не делает,
// и счётчик «записано» врал бы бухгалтеру).

export interface GrossRow {
  employeeId: string;
  cents: number;
}

/** `current` — брутто месяца по сотрудникам из ответа worktime_month (null — не внесено). */
export function splitGrossRows(
  rows: GrossRow[],
  current: ReadonlyMap<string, number | null>,
): { toWrite: GrossRow[]; unchanged: number } {
  const toWrite: GrossRow[] = [];
  let unchanged = 0;
  for (const r of rows) {
    if (current.get(r.employeeId) === r.cents) unchanged++;
    else toWrite.push(r);
  }
  return { toWrite, unchanged };
}
