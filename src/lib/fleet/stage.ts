import type { VehicleStatus, HealthStatus } from "@/types/database";

// Единая «стадия» машины — производная, в БД не хранится (вариант A).
export type VehicleStage =
  | "broken"
  | "in_repair"
  | "service_overdue"
  | "service_soon"
  | "working"
  | "free";

// Схлопываем операционный статус + здоровье по ТО в одну стадию по приоритету:
// сломана > на ремонте > просрочен сервис > скоро сервис > в работе > свободна.
// «В работе» vs «Свободна» решает наличие закреплённого водителя, а не ручной
// статус: есть водитель → машина на линии, нет → свободна.
export function resolveVehicleStage(
  status: VehicleStatus,
  health: HealthStatus,
  hasDriver: boolean,
  /**
   * Внесено ли первое ТО. Здоровье считает база от `last_service_odometer`, и у
   * машины из импорта пробега он нулевой: `0 + интервал − 149 441` даёт огромный
   * минус, функция честно отдаёт 'red', и машина, которой ТО ни разу не вносили,
   * стоит в парке «Просрочен сервис» (прод, 23.09). Пока базы нет, сервисного
   * сигнала нет вовсе — то же правило, что у счётчика «до ТО» (22.09).
   * Умолчание `true` оставлено намеренно: вызывающий, у которого пробега ТО под
   * рукой нет, ведёт себя как раньше, а не тихо гасит красный статус всем.
   */
  hasServiceBase = true,
): VehicleStage {
  if (status === "out_of_service") return "broken";
  if (status === "in_maintenance") return "in_repair";
  // Доступна (не в ремонте / не сломана) — смотрим на сервис.
  if (hasServiceBase) {
    if (health === "red") return "service_overdue";
    if (health === "yellow") return "service_soon";
  }
  if (hasDriver) return "working";
  return "free"; // нет закреплённого водителя
}

/**
 * Сервис просрочен по данным ТО — независимо от того, что написано на метке
 * стадии. Красный сигнал базы (до ТО 500 км и меньше) при внесённом первом ТО.
 * По этому признаку строка поднимается наверх списка «Автопарк» (владелец 24.11).
 */
export function isServiceOverdue(health: HealthStatus, hasServiceBase: boolean): boolean {
  return hasServiceBase && health === "red";
}

/**
 * Просрочка ТО, которую метка стадии НЕ показывает: машина сломана или в
 * ремонте, и на её строке стоит «Сломана» / «В ремонте» (операционка важнее
 * сервиса, см. `resolveVehicleStage`). Владелец 24.11: «машина просто в списке,
 * и мы даже не знаем, что там ТО просроченное» — таким строкам нужна вторая,
 * сервисная пометка рядом с меткой стадии.
 */
export function serviceOverdueBesideStage(
  status: VehicleStatus,
  health: HealthStatus,
  hasServiceBase: boolean,
): boolean {
  return isServiceOverdue(health, hasServiceBase) && (status === "out_of_service" || status === "in_maintenance");
}

// Цвет точки чипа (Tailwind-классы).
export const STAGE_COLOR: Record<VehicleStage, string> = {
  broken: "bg-slate-400",
  in_repair: "bg-amber-500",
  service_overdue: "bg-red-500",
  service_soon: "bg-yellow-400",
  working: "bg-emerald-500",
  free: "bg-sky-500",
};

// i18n-ключ ярлыка стадии (см. messages.ts).
export const STAGE_LABEL_KEY: Record<VehicleStage, string> = {
  broken: "vehicleStageBroken",
  in_repair: "vehicleStageInRepair",
  service_overdue: "vehicleStageServiceOverdue",
  service_soon: "vehicleStageServiceSoon",
  working: "vehicleStageWorking",
  free: "vehicleStageFree",
};

// Фильтры списка флота (решение владельца 20.10): три стадии без остатка —
// «Дефект» (сломана или на ремонте: ехать не может), «В работе» (есть водитель),
// «Свободна» (водителя нет). Сервис фильтром больше не является: машина с
// просроченным ТО считается по водителю, а само ТО видно бейджем и в «ТО по
// пробегу». Четвёртая плитка «Всего» — это отсутствие фильтра, не стадия.
export type VehicleStageFilter = "working" | "free" | "defect";

export const VEHICLE_STAGE_FILTERS: VehicleStageFilter[] = ["working", "free", "defect"];

/** Ключ плитки «Всего» (без фильтра) — рядом со стадиями в ряду плиток. */
export const STAGE_FILTER_ALL = "all";

export function stageToFilter(stage: VehicleStage, hasDriver: boolean): VehicleStageFilter {
  if (stage === "broken" || stage === "in_repair") return "defect";
  // Сервисные стадии не знают о водителе — решает он, как у working/free.
  return hasDriver ? "working" : "free";
}

// i18n-ключи плиток-фильтров.
export const STAGE_FILTER_LABEL_KEY: Record<VehicleStageFilter, string> = {
  working: "vehicleStageWorking",
  free: "vehicleStageFree",
  defect: "vehicleStageDefect",
};
