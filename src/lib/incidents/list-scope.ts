// src/lib/incidents/list-scope.ts — сужение списков штрафов и ДТП (QA 30.09, F15).
//
// Из «По водителям» человек нажимает на карточку «3 ДТП за сентябрь» и обязан
// увидеть в списке ровно эти три. Раньше ссылка несла только водителя, и список
// показывал все его дела за всё время — число на карточке и число в списке
// расходились без объяснения.
//
// Правило периода — ТО ЖЕ, что у статистики (`fineStatsByDriver`,
// `accidentStatsByDriver`): день момента в поясе фирмы, границы включительно,
// ошибочные (voided) не входят. Без периода список ведёт себя как прежде:
// ошибочные видны серыми — это история, а не расход.
import { todayIn } from "@/lib/i18n/datetime";
import { normRef } from "@/lib/import/duplicates";
import { isFineDate, shiftDay } from "./period";

export interface ListPeriod {
  from: string;
  to: string;
}

/** Период из адреса списка: обе даты настоящие, перепутанные концы разворачиваем. */
export function listPeriodFromSearch(sp: { from?: string; to?: string }): ListPeriod | null {
  const from = sp.from?.trim();
  const to = sp.to?.trim();
  if (!isFineDate(from) || !isFineDate(to)) return null;
  return from <= to ? { from, to } : { from: to, to: from };
}

/** Окно запроса к базе — на сутки шире с обеих сторон, точная отсечка в `inListScope`. */
export function listPeriodWindow(p: ListPeriod): { gte: string; lte: string } {
  return { gte: `${shiftDay(p.from, -1)}T00:00:00Z`, lte: `${shiftDay(p.to, 1)}T23:59:59Z` };
}

export interface ListScope {
  vehicleId: string | null;
  /** Конкретный водитель; `noDriver` — строки без водителя (`driver=none`). */
  driverId: string | null;
  noDriver: boolean;
  /** Водитель, названный в письме текстом (нет в списке): `?name=`. */
  name: string | null;
  period: ListPeriod | null;
}

export function listScopeFromSearch(sp: { vehicle?: string; driver?: string; name?: string; from?: string; to?: string }): ListScope {
  const driverParam = sp.driver?.trim() || null;
  const noDriver = driverParam === "none";
  return {
    vehicleId: sp.vehicle?.trim() || null,
    driverId: noDriver ? null : driverParam,
    noDriver,
    name: sp.name?.trim() || null,
    period: listPeriodFromSearch(sp),
  };
}

export function inListScope(
  r: { vehicle_id: string | null; driver_id: string | null; driver_name?: string | null; occurred_at: string; voided_at: string | null },
  s: ListScope,
  tz: string,
): boolean {
  if (s.vehicleId && r.vehicle_id !== s.vehicleId) return false;
  if (s.driverId && r.driver_id !== s.driverId) return false;
  if (s.noDriver && r.driver_id !== null) return false;
  // Только строки БЕЗ привязанного сотрудника: импорт хранит driver_name и у привязанных.
  if (s.name && (r.driver_id !== null || normRef(r.driver_name ?? "") !== normRef(s.name))) return false;
  if (s.period) {
    if (r.voided_at) return false;
    const day = todayIn(tz, new Date(r.occurred_at));
    if (day < s.period.from || day > s.period.to) return false;
  }
  return true;
}

/** Параметры адреса списка, которые держат область экрана (чипы статуса их не снимают). */
export function listScopeQuery(s: ListScope, drop?: "period"): URLSearchParams {
  const q = new URLSearchParams();
  if (s.vehicleId) q.set("vehicle", s.vehicleId);
  if (s.noDriver) q.set("driver", "none");
  else if (s.driverId) q.set("driver", s.driverId);
  if (s.name) q.set("name", s.name);
  if (s.period && drop !== "period") {
    q.set("from", s.period.from);
    q.set("to", s.period.to);
  }
  return q;
}
