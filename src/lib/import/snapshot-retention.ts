// Срок жизни снимков импорта и их связь с человеком. Без I/O.
//
// Снимок с содержимым (`before` заполнен) — строка «как было» целиком. У листа
// сотрудников это имя, адрес, Steuer-ID, SV-номер и IBAN. Нужен он ровно для
// одного: отката загрузки, а откат возможен 30 дней. До 14.11.2026 снимки не
// удалялись никогда, и стирание человека по ст. 17 DSGVO их не трогало: номера
// стёртого сотрудника оставались в снимке, а откат в те же 30 дней вернул бы
// их в карточку. Решение владельца 14.11.2026 (вопрос 77): содержимое уходит
// по сроку отката, а при стирании человека — сразу.
//
// ОТМЕТКУ «строку создал импорт» (`before is null`) чистка не трогает. В ней нет
// данных — только таблица и id записи, — а читают её бессрочно: численность
// («должность по умолчанию из файла»), список машин и досье («заведена
// загрузкой, которую откатили»).
import type { TrackedTable } from "./archive-writer";
import { ROLLBACK_DAYS } from "./rollback";

/**
 * Сколько дней живёт содержимое снимка: срок отката плюс сутки запаса.
 *
 * Запас — для отката, начатого в последний час срока: он сначала читает снимки
 * страницами и только потом пишет. Удали чистка снимки ровно на тридцатый день,
 * такой откат восстановил бы половину строк и отметил загрузку откаченной.
 */
export const SNAPSHOT_CONTENT_DAYS = ROLLBACK_DAYS + 1;

/** Снимки с содержимым, созданные раньше этого момента, удаляются. */
export function snapshotContentCutoff(now: Date): string {
  return new Date(now.getTime() - SNAPSHOT_CONTENT_DAYS * 86_400_000).toISOString();
}

/**
 * Где в снимке таблицы стоит человек — решение для стирания по ст. 17.
 *
 *  • `"record"` — снимок и есть строка человека: `record_id` = id сотрудника;
 *  • имя ключа  — строка принадлежит человеку и несёт о нём данные: его id лежит
 *                 в `before` под этим ключом (документ сотрудника: номер, сроки,
 *                 путь к файлу; штраф: имя водителя из письма);
 *  • `null`     — о человеке в строке только его id (закрепление машины, держатель
 *                 карты, тур): имени, адреса и номеров там нет, снимок уйдёт по сроку.
 *
 * Тип `Record<TrackedTable, …>` — сторож: новая таблица в импорте без решения
 * здесь не соберётся.
 */
export const SNAPSHOT_PERSON_KEY: Record<TrackedTable, "record" | string | null> = {
  employees: "record",
  employee_documents: "employee_id",
  // Сегодня у штрафов только отметки «создан загрузкой» (275). Появится снимок
  // перед правкой — в нём будет `driver_name`, и стирание его уже уберёт.
  fines: "driver_id",
  vehicles: null,
  fuel_cards: null,
  vehicle_documents: null,
  tours: null,
  insurance_policies: null,
  insurance_premiums: null,
  inventory_items: null,
  inventory_places: null,
};

/** Один запрос удаления при стирании человека: таблица снимка и колонка-фильтр. */
export interface SnapshotErasureFilter {
  table: TrackedTable;
  /** Колонка `import_row_snapshots` или путь в `before` (синтаксис PostgREST). */
  column: string;
}

/** Какими запросами снимки человека находятся при стирании. */
export function snapshotErasureFilters(): SnapshotErasureFilter[] {
  const filters: SnapshotErasureFilter[] = [];
  for (const [table, key] of Object.entries(SNAPSHOT_PERSON_KEY) as [TrackedTable, string | null][]) {
    if (key === null) continue;
    filters.push({ table, column: key === "record" ? "record_id" : `before->>${key}` });
  }
  return filters;
}
