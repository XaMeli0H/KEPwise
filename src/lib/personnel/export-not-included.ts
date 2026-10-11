// src/lib/personnel/export-not-included.ts — чего нет в выгрузке данных человека (ст. 15).
//
// Действие кладёт в файл `notIncluded` — ключи JSON, которых в нём нет, потому что
// у выгружающего нет на них права. В файл никто не заглядывает сразу: экран обязан
// сказать то же словами, иначе неполная выгрузка уходит человеку как полная.
// Здесь — только соответствие «ключ файла → ключ подписи раздела»; чистая логика.

const LABEL_KEY: Record<string, string> = {
  worktimeDays: "worktime",
  payTerms: "worktime",
  worktimeMonths: "worktime",
  worktimeSettings: "worktime",
  worktimeJournal: "worktime",
  courierDays: "empExportPartCourierDays",
  severe_disability: "severeDisability",
};

/**
 * Ключи подписей разделов, которых нет в файле: в порядке файла, без повторов
 * (пять ключей рабочего времени — один раздел). Незнакомый ключ идёт как есть:
 * `t()` вернёт его же, и человек увидит хотя бы имя, а не тишину.
 */
export function notIncludedLabelKeys(notIncluded: unknown): string[] {
  if (!Array.isArray(notIncluded)) return [];
  const out: string[] = [];
  for (const key of notIncluded) {
    if (typeof key !== "string" || !key) continue;
    const label = LABEL_KEY[key] ?? key;
    if (!out.includes(label)) out.push(label);
  }
  return out;
}
