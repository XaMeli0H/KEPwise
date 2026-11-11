// src/lib/fuel-audit/vehicle-drivers-server.ts — имена водителей периода для подписей машин.
//
// Топливо общее на фирму (230): машина находки может стоять в соседнем депо, где человек не
// состоит, и RLS не отдал бы ни закреплений, ни имени. Читаем служебным клиентом
// `companyScope` — его гард первой строкой проверяет право «Топливо», и каждый запрос идёт
// с фильтром по локациям компании. Отдаём только имя, не карточку сотрудника.
import { readAll } from "@/lib/supabase/paged";
import type { SessionContext } from "@/types/database";
import { companyScope, type CompanyScope } from "./finding-details-server";
import { addDays, type Period } from "./period";
import { periodDrivers, type DriverAssignment } from "./vehicle-drivers";

/** Сколько uuid в одном `in(...)` — с запасом под лимит адреса. */
const IDS_PER_QUERY = 150;

function chunks<T>(xs: readonly T[], n: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < xs.length; i += n) out.push(xs.slice(i, i + n));
  return out;
}

/** Водитель периода: id — чтобы собрать его замечания в один блок, имя — для подписи. */
export type PeriodDriver = { id: string; name: string };

/**
 * Машина → водитель периода (`periodDrivers`) с id и именем. Машины без закреплённого
 * водителя в ответе нет — подпись тогда один госномер. По умолчанию сбой чтения не роняет
 * экран: подпись — вид, а не данные; в логе след остаётся и ответ — без водителей. С
 * `strict` ошибка пробрасывается: для тех, кто замораживает результат (итог месяца) —
 * блоки людей, собранные без водителей, легли бы в журнал как точные.
 */
export async function vehiclePeriodDrivers(
  session: SessionContext | null,
  vehicleIds: readonly string[],
  period: Pick<Period, "from" | "to">,
  tz: string,
  scopeIn?: CompanyScope,
  opts?: { strict?: boolean },
): Promise<Map<string, PeriodDriver>> {
  const ids = [...new Set(vehicleIds.filter(Boolean))];
  const out = new Map<string, PeriodDriver>();
  if (ids.length === 0) return out;
  try {
    // Гард `companyScope` — внутри: отказ в праве здесь значит «подписи без водителя», а не
    // упавшая страница; саму страницу сторожит её собственный гард.
    const scope = scopeIn ?? (await companyScope(session));
    const assignments: DriverAssignment[] = [];
    for (const part of chunks(ids, IDS_PER_QUERY)) {
      const { data, error } = await readAll<DriverAssignment>((from, to) =>
        scope.db.from("vehicle_assignments")
          .select("employee_id, vehicle_id, assigned_at, released_at, start_known")
          .in("organization_id", scope.orgIds).in("vehicle_id", part)
          // Закрепления, кончившиеся до периода, на ответ не влияют — не тащим историю целиком.
          // День запаса: конец закрепления — момент UTC, а день периода — в поясе организации.
          .or(`released_at.is.null,released_at.gte.${addDays(period.from, -1)}`)
          .order("id")
          .range(from, to),
      );
      if (error) throw new Error(error.message);
      assignments.push(...data);
    }
    const drivers = periodDrivers(assignments, ids, period, tz);
    const employeeIds = [...new Set([...drivers.values()].filter((id): id is string => Boolean(id)))];
    const names = new Map<string, string>();
    for (const part of chunks(employeeIds, IDS_PER_QUERY)) {
      const { data, error } = await scope.db.from("employees").select("id, full_name")
        .in("organization_id", scope.orgIds).in("id", part);
      if (error) throw new Error(error.message);
      for (const e of (data ?? []) as { id: string; full_name: string }[]) names.set(e.id, e.full_name);
    }
    for (const [vehicleId, employeeId] of drivers) {
      const name = employeeId ? names.get(employeeId) : undefined;
      if (employeeId && name) out.set(vehicleId, { id: employeeId, name });
    }
  } catch (e) {
    console.error("[fuel-audit] vehicle drivers:", e instanceof Error ? e.message : e);
    if (opts?.strict) throw e;
  }
  return out;
}
