// src/lib/import/employee-fill.ts — строка файла дополняет уже заведённую карточку.
//
// С 17.10 доступ выдаётся только к существующей карточке сотрудника. В новой
// фирме владелец сначала заводит КОРОТКУЮ карточку (имя и почта) для человека
// из офиса, а тот уже грузит файлом всех остальных — в том числе себя. Раньше
// его строка совпадала с короткой карточкой по имени, получала бейдж «дубль» и
// выбрасывалась: адрес, дата рождения и прочее до карточки не доезжали.
//
// Правило (решение владельца 17.10): совпавшая строка дописывает в карточку
// ТОЛЬКО пустые поля. Заполненное не перезаписывается никогда. Строки нашей
// выгрузки (record_id) сюда не попадают — они обновление, а не дубль.
//
// Без I/O: карточки и строку даёт вызывающий код, тест проверяет инвариант.

import { normRef } from "./duplicates";
import { nameRefKeys } from "./name-keys";
import { employeeUpdatePatch } from "./insert-values";
import type { EmployeeCandidate } from "./schema";

/**
 * Колонки, которые строка файла может дописать в пустую карточку. Белый список,
 * а не «всё, что дал патч»: id, организация, учётная запись, архив, фото и само
 * имя (по нему строка и нашлась) сюда не входят и тронуты быть не могут.
 */
export const EMPLOYEE_FILL_COLUMNS = [
  "first_name",
  "last_name",
  "employee_code",
  "phone",
  "email",
  "address_street",
  "address_postal_code",
  "address_city",
  "birth_name",
  "birth_place",
  "gender",
  "nationality",
  "weekly_hours",
  "probation",
  "probation_months",
  "other_employment",
  "other_employment_marginal",
  "birth_date",
  "employed_since",
  "internship_started_on",
  "employment_type",
  "job_role",
  "is_flex",
  "extra_km",
  "vacation_days_per_year",
  "vacation_prorated",
  "notes",
  "tax_id",
  "social_security_number",
  "health_insurance",
  "personengruppe",
  "iban",
  "children_count",
  "licence_categories",
  "licence_country",
] as const;

/** Что нужно знать о карточке, чтобы найти её и понять, что в ней пусто. */
export type EmployeeCard = {
  id: string;
  full_name: string | null;
  employee_code: string | null;
  archived_at: string | null;
  user_id: string | null;
} & Partial<Record<(typeof EMPLOYEE_FILL_COLUMNS)[number], unknown>>;

/** Колонки выборки карточек — для `.select(...)` в роуте и в импорте. */
export const EMPLOYEE_CARD_SELECT = [
  "id",
  "full_name",
  "employee_code",
  "archived_at",
  "user_id",
  ...EMPLOYEE_FILL_COLUMNS,
].join(", ");

/**
 * Пустое ли поле карточки. Пусто — null, пустая строка, пустой список
 * категорий прав (у колонки not null default '{}') и вид занятости `unknown`
 * («не указано» — это умолчание схемы, а не выбор человека). Флаги и числа со
 * значением — заполнены, даже если это умолчание: отличить умолчание от
 * выбора нельзя, а перезаписать выбор хуже, чем не дописать.
 */
export function isEmptyCardValue(column: string, value: unknown): boolean {
  if (value === undefined || value === null) return true;
  if (typeof value === "string") {
    if (!value.trim()) return true;
    return column === "employment_type" && value === "unknown";
  }
  if (Array.isArray(value)) return value.length === 0;
  return false;
}

const ADDRESS = ["address_street", "address_postal_code", "address_city"] as const;

/**
 * Что строка файла допишет в карточку: только поля, пустые в карточке и
 * заполненные в файле. Пустая ячейка не пишет ничего (то же правило, что у
 * вставки: insert-values.ts).
 *
 * Связанные поля — группой, иначе карточка соберёт чужое из двух источников:
 * - адрес дописывается, только если в карточке нет ни одной его части — улица
 *   из файла рядом с городом из карточки была бы чужим адресом;
 * - месяцы Probezeit и «geringfügig» — только если итоговое «да» у своего
 *   флага, как в карточке;
 * - почта у карточки с учётной записью не дописывается: это почта входа, её
 *   меняют в «Команде и правах», а не файлом.
 */
export function employeeFillPatch(
  card: EmployeeCard,
  row: EmployeeCandidate,
  fullName: string,
): Record<string, unknown> {
  const fromFile = employeeUpdatePatch(row, fullName);
  const out: Record<string, unknown> = {};
  for (const column of EMPLOYEE_FILL_COLUMNS) {
    const value = fromFile[column];
    if (isEmptyCardValue(column, value)) continue; // в файле пусто — не пишем
    if (!isEmptyCardValue(column, card[column])) continue; // в карточке есть — не трогаем
    out[column] = value;
  }
  if (ADDRESS.some((k) => !isEmptyCardValue(k, card[k]))) {
    for (const k of ADDRESS) delete out[k];
  }
  if ((out.probation ?? card.probation) !== true) delete out.probation_months;
  if ((out.other_employment ?? card.other_employment) !== true) delete out.other_employment_marginal;
  if (card.user_id) delete out.email;
  return out;
}

/** Ключи поиска: имя в любом порядке слов и табельный номер. */
function cardKeys(name: string | null | undefined, code: string | null | undefined): string[] {
  const keys = nameRefKeys(name);
  if (code?.trim()) keys.push(normRef(code));
  return keys;
}

export type EmployeeCardIndex = Map<string, EmployeeCard[]>;

export function indexEmployeeCards(cards: readonly EmployeeCard[]): EmployeeCardIndex {
  const index: EmployeeCardIndex = new Map();
  for (const card of cards) {
    for (const key of new Set(cardKeys(card.full_name, card.employee_code))) {
      const list = index.get(key) ?? [];
      list.push(card);
      index.set(key, list);
    }
  }
  return index;
}

/**
 * Какой карточке соответствует строка файла (по имени или табельному номеру):
 * - `none` — новой человек, строку заводим;
 * - `one` — ровно одна действующая карточка, её можно дополнить;
 * - `ambiguous` — подходят несколько карточек (тёзки, или имя ведёт к одной, а
 *   номер к другой) — угадывать нельзя, строка остаётся дублем;
 * - `archived` — единственная подходящая карточка в архиве: архив не
 *   дописываем, строка остаётся дублем.
 */
export type EmployeeMatch =
  | { kind: "none" }
  | { kind: "one"; card: EmployeeCard }
  | { kind: "ambiguous" }
  | { kind: "archived"; card: EmployeeCard };

export function matchEmployeeCard(index: EmployeeCardIndex, row: EmployeeCandidate): EmployeeMatch {
  const found = new Map<string, EmployeeCard>();
  for (const key of cardKeys(row.full_name, row.employee_code)) {
    for (const card of index.get(key) ?? []) found.set(card.id, card);
  }
  if (found.size === 0) return { kind: "none" };
  if (found.size > 1) return { kind: "ambiguous" };
  const [card] = found.values();
  return card.archived_at ? { kind: "archived", card } : { kind: "one", card };
}

/** Ключи строки для поиска повторов внутри одного файла. */
export function rowKeys(row: EmployeeCandidate): string[] {
  return cardKeys(row.full_name, row.employee_code);
}
