// src/lib/fuel/vehicle-link.ts — куда ведёт номер машины на экранах топлива (230, решение 2).
//
// Топливо одно на фирму, а машины стоят в локациях. Карточка автопарка `/fleet/<id>` читает
// машину RLS ТЕКУЩЕЙ локации и требует права «Автопарк» или «Мастерская»: машина соседнего
// депо или человек без этих прав получили бы отказ или «не найдено». Топливная карточка
// `/fuel/<id>` открывает машину любой локации компании (только на чтение, если она не здесь),
// поэтому она — путь по умолчанию, а в автопарк ведём лишь тогда, когда он точно откроется.
// Переход машина депо А → машина депо Б не переключает локацию и не даёт отказа.
import { hasModuleAccess } from "@/lib/auth/session";
import type { SessionContext } from "@/types/database";

/**
 * Номер машины на экранах топлива — ссылка, только если человек может её открыть (спек
 * 2026-10-11, § 4.1): право «Автопарк» или «Мастерская» (гард карточки `/fleet/<id>`) и
 * машина его локации (карточку читает RLS текущей локации). Иначе null — номер остаётся
 * текстом: топливная карточка `/fuel/<id>`, куда вёл `fuelVehicleHref`, уходит.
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
 * Адрес машины с экрана топлива: автопарк — только своя локация и право; иначе топливо.
 * Старый путь: остаётся, пока жива топливная карточка машины; новым экранам — `vehicleHref`.
 */
export function fuelVehicleHref(v: VehicleLinkInput): string {
  const id = encodeURIComponent(v.vehicleId);
  return v.canOpenFleet && v.vehicleOrgId !== null && v.vehicleOrgId === v.hereOrgId ? `/fleet/${id}` : `/fuel/${id}`;
}

/**
 * Можно ли на топливной карточке машины вносить месяц и править пробег: только в локации
 * машины (прогулка п. 6). Машина другой локации открывается только на чтение — её месячные
 * записи и обход одометра принадлежат депо, где она стоит.
 */
export function isVehicleHere(vehicleOrgId: string | null, hereOrgId: string): boolean {
  return vehicleOrgId !== null && vehicleOrgId === hereOrgId;
}
