// Ключи уже внесённых повреждений для разметки дублей в предпросмотре импорта.
import { normRef } from "@/lib/import/duplicates";

export type DamageMarkRef = {
  comment: string | null;
  inspection: { vehicle_id: string } | { vehicle_id: string }[] | null;
};

/**
 * `машина:комментарий` для каждой метки. Машина берётся из вложенного осмотра
 * (embed `inspection:vehicle_damage_inspections!inner(vehicle_id)`), поэтому
 * второго запроса `.in("id", все осмотры фирмы)` нет: с ~200 осмотров шлюз
 * отвечал 414, ошибку глотали, ключи пустели и каждое уже внесённое
 * повреждение выглядело новым — импорт создавал дубли (17.11.2026).
 */
export function damageKeysOf(marks: DamageMarkRef[]): Set<string> {
  const keys = new Set<string>();
  for (const m of marks) {
    const ins = Array.isArray(m.inspection) ? m.inspection[0] : m.inspection;
    if (ins?.vehicle_id && m.comment) keys.add(`${ins.vehicle_id}:${normRef(m.comment)}`);
  }
  return keys;
}
