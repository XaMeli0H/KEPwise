// «Увольнение ждёт возврата машины» — строка напоминаний админу и тем, кто вправе
// оформить «Возврат машины» (решения 17.10).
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
  employees: { id: string; full_name: string | null } | { id: string; full_name: string | null }[] | null;
};

/** Структурный зритель — то же, что ReminderViewer в personal.ts, без импорта (цикл). */
type DismissalVehicleViewer = {
  membership?: { is_owner?: boolean; module_access?: Partial<Record<string, string>> | null } | null;
  /** Подписка организации; нет контекста — запись открыта (как `canWrite` сессии). */
  billing?: { accessLevel?: string } | null;
  isPlatformAdmin: boolean;
};

/**
 * Кому строка «увольнение ждёт возврата машины». Админу фирмы — как и раньше: он видит
 * всех. И тому, кто сам может оформить акт возврата: «Автопарк: изменять» при открытой
 * записи — то же, что `canEditModule(session, "fleet")` у `handOverVehicle`. При
 * подписке «только чтение» акт не проведёт никто, поэтому зовём лишь админа (строка ему
 * и раньше шла без оглядки на подписку). По СВОЕМУ членству: провайдеру в чужой фирме не
 * шлём — машину принимает фирма.
 */
export function mayReceiveDismissalVehicleReminder(viewer: DismissalVehicleViewer): boolean {
  const m = viewer.membership;
  if (!m) return false;
  if (m.is_owner || m.module_access?.admin === "edit") return true;
  if (m.module_access?.fleet !== "edit") return false;
  if (viewer.isPlatformAdmin) return true;
  return !viewer.billing || viewer.billing.accessLevel === "full";
}

export function dismissalVehicleReminders(rows: readonly DueDismissalVehicleRow[]): Reminder[] {
  const byEmployee = new Map<string, { name: string; plates: string[] }>();
  for (const r of rows) {
    // Связь «многие к одному» приходит объектом, типы без схемы обещают массив.
    const e = Array.isArray(r.employees) ? (r.employees[0] ?? null) : r.employees;
    if (!e?.id) continue;
    // Госномер — единственное имя машины для людей (23.10); пустой — «?», но строку не прячем.
    const plate = r.plate_number?.trim() || "?";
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
