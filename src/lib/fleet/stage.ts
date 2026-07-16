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
export function resolveVehicleStage(
  status: VehicleStatus,
  health: HealthStatus,
): VehicleStage {
  if (status === "out_of_service") return "broken";
  if (status === "in_maintenance") return "in_repair";
  // Доступна по статусу (active | at_base | reserved) — смотрим на сервис.
  if (health === "red") return "service_overdue";
  if (health === "yellow") return "service_soon";
  if (status === "active") return "working";
  return "free"; // at_base | reserved при зелёном сервисе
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

// Фильтры списка флота: 5 понятных стадий (обе «сервисных» — один фильтр).
export type VehicleStageFilter =
  | "free"
  | "working"
  | "service"
  | "in_repair"
  | "broken";

export const VEHICLE_STAGE_FILTERS: VehicleStageFilter[] = [
  "free",
  "working",
  "service",
  "in_repair",
  "broken",
];

export function stageToFilter(stage: VehicleStage): VehicleStageFilter {
  if (stage === "service_soon" || stage === "service_overdue") return "service";
  return stage; // broken | in_repair | working | free совпадают 1:1
}

export const STAGE_FILTER_LABEL_KEY: Record<VehicleStageFilter, string> = {
  free: "vehicleStageFree",
  working: "vehicleStageWorking",
  service: "vehicleStageServiceSoon",
  in_repair: "vehicleStageInRepair",
  broken: "vehicleStageBroken",
};
