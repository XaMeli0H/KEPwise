// src/lib/import/run-sheet.ts — какой лист записать загрузке и можно ли хранить исходник.
//
// Лист загрузки решает, кто видит её снимки, исходник и может её откатить
// (can_use_import_sheet, 106/225). Называть его по СОДЕРЖИМОМУ файла нельзя:
// кадровик, загрузивший выгрузку админа (сотрудники + машины + Inventar),
// получил бы имя `mixed_employees_inventory_vehicles`, база отказала бы в
// загрузке — и он потерял бы откат того, что пишет сам (разбор 06.10, I1/I2).
// Поэтому имя — по листам, которые человек вправе ПИСАТЬ: ровно их и пишет
// importAll, ровно их снимки лягут в загрузку.
//
// Исходник — дело другое: в нём весь файл, с листами, на которые права нет.
// Храним его, только если каждый, кто увидит загрузку, вправе видеть и всё
// содержимое: либо человек пишет все листы файла, либо загрузка под кадровым
// правом (правило 106: кадровик видит смешанную книгу целиком). Иначе загрузка
// заводится без файла — откат есть, чужих данных в чужой папке нет.
//
// Без I/O — проверяется тестом.
import type { ImportSheet } from "@/types/database";

/** Лист шаблона → модуль, правка которого даёт право на лист (как в 225). */
export const RUN_SECTION_MODULE = {
  cards: "fuel",
  employees: "hr",
  // «Bußgelder» (275): штрафы — модуль «ДТП и штрафы».
  fines: "incidents",
  inventory: "inventory",
  vehicles: "fleet",
} as const;

export type RunSection = keyof typeof RUN_SECTION_MODULE;

/** Листы по алфавиту — так их перечисляет составное имя `mixed_…`. */
const ORDER: RunSection[] = ["cards", "employees", "fines", "inventory", "vehicles"];

export interface RunSheetPlan {
  /** Лист загрузки; null — писать человеку нечего, загрузку не заводим. */
  sheet: ImportSheet | null;
  /** Класть ли исходник в бакет. */
  storeFile: boolean;
}

export function runSheetFor(
  present: readonly RunSection[],
  canEdit: (module: string) => boolean,
): RunSheetPlan {
  const inFile = ORDER.filter((s) => present.includes(s));
  const writable = inFile.filter((s) => canEdit(RUN_SECTION_MODULE[s]));
  if (!writable.length) return { sheet: null, storeFile: false };
  const sheet = (writable.length === 1 ? writable[0] : `mixed_${writable.join("_")}`) as ImportSheet;
  const storeFile = writable.length === inFile.length || writable.includes("employees");
  return { sheet, storeFile };
}

/**
 * Подходит ли загрузка к payload: каждый лист, который человек вправе писать и
 * который в payload не пуст, обязан быть в имени загрузки. Листы без права
 * importAll всё равно отклонит — их не считаем (иначе одна чужая строка
 * отнимала бы откат у всего остального).
 */
export function runMatchesPayload(sheet: string, writableSections: readonly RunSection[]): boolean {
  // Загрузка до 225: книга под кадровым правом. Снимки инвентаря в неё не
  // кладём — их читал бы кадровик без «Инвентаря».
  if (sheet === "mixed") return !writableSections.includes("inventory");
  const allowed = new Set<string>(sheet.startsWith("mixed_") ? sheet.slice(6).split("_") : [sheet]);
  return writableSections.every((s) => allowed.has(s));
}
