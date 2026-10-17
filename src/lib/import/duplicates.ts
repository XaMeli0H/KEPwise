// Чистая разметка дублей: кандидаты импорта против уже существующих данных
// организации. Дубль показывается в предпросмотре бейджем и исключается из
// записи. Исключение — сотрудник (17.10): строка, совпавшая с одной действующей
// карточкой, не дубль, а дополнение её пустых полей (employee-fill.ts).
// Без I/O — карты/множества готовит вызывающий код (роут).

import type { AnalyzeResult } from "./schema";

export const normRef = (s: string) => s.toUpperCase().replace(/\s+/g, "");
import { findByName, nameRefKeys } from "@/lib/import/name-keys";
import {
  employeeFillKept,
  employeeFillPatch,
  indexEmployeeCards,
  matchEmployeeCard,
  rowKeys,
  type EmployeeCard,
} from "@/lib/import/employee-fill";

export interface ExistingData {
  /** norm(fleet_number) и norm(plate_number) существующих машин. */
  vehicleRefs: Set<string>;
  /** norm(plate/fleet) → vehicle id (для повреждений). */
  vehicleIdByRef: Map<string, string>;
  /** norm(full_name) и norm(employee_code) существующих сотрудников. */
  employeeRefs: Set<string>;
  /** norm(имя/код) → employee id (для отпусков). */
  employeeIdByRef: Map<string, string>;
  /** `${employeeId}:${starts_on}` существующих отпусков. */
  leaveKeys: Set<string>;
  /** `${vehicleId}:${norm(описание)}` открытых меток повреждений. */
  damageKeys: Set<string>;
  /** normRef(номер) существующих топливных карт. */
  cardNumbers: Set<string>;
  /**
   * Карточки сотрудников со всеми полями, которые файл может дописать. Есть —
   * совпавшая строка не выбрасывается дублем, а дополняет пустые поля карточки
   * (employee-fill.ts). Нет — разметка как раньше, по одним ключам.
   */
  employeeCards?: EmployeeCard[];
  /** id уже заведённых записей по разделам — для строк, вернувшихся из выгрузки. */
  recordIds: { employees: Set<string>; vehicles: Set<string>; cards: Set<string> };
}

/**
 * Строка вернулась из нашей выгрузки? Тогда это обновление, а не дубль. Чужой
 * или выдуманный идентификатор отбрасываем — такая строка пойдёт как новая, и
 * дальше её судьбу решает обычная проверка на дубль.
 */
function markUpdate<T extends { record_id?: string; update?: boolean }>(
  row: T,
  known: Set<string>,
): { row: T; isUpdate: boolean } {
  if (!row.record_id) return { row, isUpdate: false };
  if (known.has(row.record_id)) return { row: { ...row, update: true }, isUpdate: true };
  const rest = { ...row };
  delete rest.record_id;
  return { row: rest, isUpdate: false };
}

/** Помечает кандидатов `duplicate: true`; в остальном результат не меняется. */
export function markDuplicates(result: AnalyzeResult, existing: ExistingData): AnalyzeResult {
  const seenVehicles = new Set<string>();
  const vehicles = result.vehicles.map((raw) => {
    const { row: r, isUpdate } = markUpdate(raw, existing.recordIds.vehicles);
    if (isUpdate) return r;
    const ref = normRef(r.fleet_number || r.plate_number || "");
    const dup = Boolean(ref && (existing.vehicleRefs.has(ref) || seenVehicles.has(ref)));
    if (ref) seenVehicles.add(ref);
    return dup ? { ...r, duplicate: true } : r;
  });

  const seenEmployees = new Set<string>();
  const cardIndex = existing.employeeCards ? indexEmployeeCards(existing.employeeCards) : null;
  const employees = result.employees.map((raw) => {
    const { row: r, isUpdate } = markUpdate(raw, existing.recordIds.employees);
    if (isUpdate) return r;
    if (cardIndex) {
      // Повтор внутри файла — дубль как раньше: дописывает только первая строка.
      const keys = rowKeys(r);
      const repeat = keys.some((k) => seenEmployees.has(k));
      for (const k of keys) seenEmployees.add(k);
      if (repeat) return { ...r, duplicate: true };
      const match = matchEmployeeCard(cardIndex, r);
      if (match.kind === "none") return r;
      if (match.kind !== "one") return { ...r, duplicate: true, dup_reason: match.kind };
      const name = r.full_name?.trim() ?? "";
      const fields = Object.keys(employeeFillPatch(match.card, r, name));
      if (!fields.length) return { ...r, duplicate: true, dup_reason: "nothing" as const };
      const kept = employeeFillKept(match.card, r, name);
      return {
        ...r,
        fill_fields: fields,
        fill_name: match.card.full_name ?? "",
        ...(kept.length ? { fill_kept: kept } : {}),
      };
    }
    // Дубль — если совпал хоть один порядок слов (name-keys): в файле имя
    // может стоять «Фамилия Имя», а в базе — «Имя Фамилия».
    const keys = nameRefKeys(r.full_name);
    const dup = keys.some((k) => existing.employeeRefs.has(k) || seenEmployees.has(k));
    for (const k of keys) seenEmployees.add(k);
    return dup ? { ...r, duplicate: true } : r;
  });

  const seenCards = new Set<string>();
  const cards = result.cards.map((raw) => {
    const { row: r, isUpdate } = markUpdate(raw, existing.recordIds.cards);
    if (isUpdate) return r;
    const ref = normRef(r.card_number || "");
    const dup = Boolean(ref && (existing.cardNumbers.has(ref) || seenCards.has(ref)));
    if (ref) seenCards.add(ref);
    return dup ? { ...r, duplicate: true } : r;
  });

  const leaves = result.leaves.map((r) => {
    const eid = findByName(existing.employeeIdByRef, r.employee_ref);
    const dup = Boolean(eid && r.starts_on && existing.leaveKeys.has(`${eid}:${r.starts_on}`));
    return dup ? { ...r, duplicate: true } : r;
  });

  const damages = result.damages.map((r) => {
    const vid = r.vehicle_ref ? existing.vehicleIdByRef.get(normRef(r.vehicle_ref)) : undefined;
    const dup = Boolean(
      vid && r.description && existing.damageKeys.has(`${vid}:${normRef(r.description)}`),
    );
    return dup ? { ...r, duplicate: true } : r;
  });

  return { ...result, vehicles, employees, cards, leaves, damages };
}

/**
 * Сколько записей есть в системе, но НЕ вернулось в файле. Импорт их не трогает
 * — по отсутствию строки мы ничего не удаляем: строку в Excel теряют слишком
 * легко (фильтр, сортировка, отправка куска файла). Но человек должен об этом
 * знать, иначе он уверен, что удалил.
 *
 * Считаем только для файла, пришедшего из нашей выгрузки: у обычного файла с
 * новыми людьми «пропавших» строк быть не может по смыслу.
 */
export function countUntouched(
  result: AnalyzeResult,
  existing: ExistingData,
): Partial<Record<"employees" | "vehicles" | "cards", number>> {
  const out: Partial<Record<"employees" | "vehicles" | "cards", number>> = {};
  const sections = [
    ["employees", result.employees, existing.recordIds.employees],
    ["vehicles", result.vehicles, existing.recordIds.vehicles],
    ["cards", result.cards, existing.recordIds.cards],
  ] as const;

  for (const [key, rows, known] of sections) {
    const came = new Set(rows.map((r) => r.record_id).filter((id): id is string => Boolean(id)));
    if (!came.size) continue;
    const missing = [...known].filter((id) => !came.has(id)).length;
    if (missing) out[key] = missing;
  }
  return out;
}
