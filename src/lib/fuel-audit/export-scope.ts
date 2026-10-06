// src/lib/fuel-audit/export-scope.ts — чистая проверка границы строк выгрузки (см. export-scope-server.ts).

/** Строка заправки или находки в границе читателя: по машине (в т.ч. ручной) или по карте. */
export function inScope(
  subjects: { vehicles: Set<string>; cards: Set<string> },
  row: { vehicle_id?: string | null; vehicle_override_id?: string | null; card_id?: string | null },
): boolean {
  return Boolean(
    (row.vehicle_override_id && subjects.vehicles.has(row.vehicle_override_id)) ||
      (row.vehicle_id && subjects.vehicles.has(row.vehicle_id)) ||
      (row.card_id && subjects.cards.has(row.card_id)),
  );
}
