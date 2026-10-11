// src/lib/fuel/vehicle-link.ts — куда ведёт номер машины на экранах топлива (230, решение 2).
//
// Топливо одно на фирму, а машины стоят в локациях. Карточка автопарка `/fleet/<id>` читает
// машину RLS ТЕКУЩЕЙ локации и требует права «Автопарк» или «Мастерская»: машина соседнего
// депо или человек без этих прав получили бы отказ или «не найдено». Поэтому ссылка есть
// только тогда, когда карточка точно откроется; иначе номер — просто текст (спек 2026-10-11,
// § 4.1). Топливной карточки `/fuel/<id>`, куда раньше вели всех остальных, больше нет.
import { hasModuleAccess } from "@/lib/auth/session";
import type { SessionContext } from "@/types/database";

/**
 * Номер машины на экранах топлива — ссылка, только если человек может её открыть (спек
 * 2026-10-11, § 4.1): право «Автопарк» или «Мастерская» (гард карточки `/fleet/<id>`) и
 * машина его локации (карточку читает RLS текущей локации). Иначе null — номер остаётся
 * текстом.
 */
export function vehicleHref(
  session: SessionContext | null,
  vehicle: { id: string; organization_id: string },
): string | null {
  if (!session?.organization) return null;
  if (vehicle.organization_id !== session.organization.id) return null;
  if (!hasModuleAccess(session, "fleet") && !hasModuleAccess(session, "maintenance")) return null;
  return `/fleet/${encodeURIComponent(vehicle.id)}`;
}

export type VehicleLinkInput = {
  vehicleId: string;
  /** Локация машины (`vehicles.organization_id`); null — неизвестна (машина вне компании). */
  vehicleOrgId: string | null;
  /** Локация, в которой человек сейчас работает (`session.organization.id`). */
  hereOrgId: string;
  /** Пустит ли `/fleet/<id>`: право «Автопарк» или «Мастерская» (гард той страницы). */
  canOpenFleet: boolean;
};

/**
 * То же правило, что у `vehicleHref`, для экранов, где права уже посчитаны страницей
 * (аналитика): автопарк — только своя локация и право; иначе null — номер остаётся текстом.
 */
export function fuelVehicleHref(v: VehicleLinkInput): string | null {
  const here = v.canOpenFleet && v.vehicleOrgId !== null && v.vehicleOrgId === v.hereOrgId;
  return here ? `/fleet/${encodeURIComponent(v.vehicleId)}` : null;
}
