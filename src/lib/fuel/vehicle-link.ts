// src/lib/fuel/vehicle-link.ts — куда ведёт номер машины на экранах топлива (230, решение 2).
//
// Топливо одно на фирму, а машины стоят в локациях. Карточка автопарка `/fleet/<id>` читает
// машину RLS ТЕКУЩЕЙ локации и требует права «Автопарк» или «Мастерская»: машина соседнего
// депо или человек без этих прав получили бы отказ или «не найдено». Топливная карточка
// `/fuel/<id>` открывает машину любой локации компании (только на чтение, если она не здесь),
// поэтому она — путь по умолчанию, а в автопарк ведём лишь тогда, когда он точно откроется.
// Переход машина депо А → машина депо Б не переключает локацию и не даёт отказа.

export type VehicleLinkInput = {
  vehicleId: string;
  /** Локация машины (`vehicles.organization_id`); null — неизвестна (машина вне компании). */
  vehicleOrgId: string | null;
  /** Локация, в которой человек сейчас работает (`session.organization.id`). */
  hereOrgId: string;
  /** Пустит ли `/fleet/<id>`: право «Автопарк» или «Мастерская» (гард той страницы). */
  canOpenFleet: boolean;
};

/** Адрес машины с экрана топлива: автопарк — только своя локация и право; иначе топливо. */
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
