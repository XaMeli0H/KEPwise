// «Увольнение ждёт возврата машины» — строка напоминаний админу (решение 17.10).
//
// Назначенное увольнение доводит ночная задача, но машину она не снимает:
// машина уходит от водителя только актом «Возврат машины» / «Замена». Дата
// прошла, а машина за человеком — он остаётся в штате, и ночь за ночью задача
// его пропускает (`sweepDueDismissals`). Без этой строки об этом знала бы только
// карточка сотрудника, которую никто не открывает: человек ушёл, а в списках
// числится, с машиной и входом в фирму.
//
// Красная и без крестика, как «уволен, а вход открыт»: пока машина не принята,
// уволенный формально её водитель, и прятать это нельзя.
import type { Reminder } from "./query";

export type DueDismissalVehicleRow = {
  plate_number: string | null;
  fleet_number: string | number | null;
  employees: { id: string; full_name: string | null } | { id: string; full_name: string | null }[] | null;
};

export function dismissalVehicleReminders(rows: readonly DueDismissalVehicleRow[]): Reminder[] {
  const byEmployee = new Map<string, { name: string; plates: string[] }>();
  for (const r of rows) {
    // Связь «многие к одному» приходит объектом, типы без схемы обещают массив.
    const e = Array.isArray(r.employees) ? (r.employees[0] ?? null) : r.employees;
    if (!e?.id) continue;
    const plate = r.plate_number?.trim() ? r.plate_number.trim() : String(r.fleet_number ?? "?");
    const entry = byEmployee.get(e.id) ?? { name: e.full_name ?? "", plates: [] };
    entry.plates.push(plate);
    byEmployee.set(e.id, entry);
  }
  return [...byEmployee].map(([id, { name, plates }]) => ({
    key: `dismissal-vehicle-${id}`,
    category: "dismissal",
    title: name,
    detail: "",
    detailKey: "remDismissalWaitsVehicle",
    detailParams: { plate: plates.join(", ") },
    href: `/employees/${id}`,
    severity: "red",
    actionRequired: true,
  }));
}
