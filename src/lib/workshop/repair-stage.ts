// Этапы ремонта и права на действия — ЧИСТАЯ логика. Без I/O.
// Зеркало функций базы (repair_set_stage, repair_cancel, repair_delete,
// repair_sync_vehicle_status): база решает по-настоящему, это — чтобы экран не
// предлагал кнопку, которая закончится отказом.
import type { VehicleStatus } from "@/types/database";

export type RepairStage = "new" | "in_progress" | "done" | "cancelled";
export type RepairKind = "repair" | "recorded";

export function nextStage(stage: RepairStage): RepairStage | null {
  if (stage === "new") return "in_progress";
  if (stage === "in_progress") return "done";
  return null;
}

/** «Записанная» работа в «В работе» не была — шага назад у неё нет. */
export function prevStage(stage: RepairStage, kind: RepairKind): RepairStage | null {
  if (stage === "done") return kind === "recorded" ? null : "in_progress";
  if (stage === "in_progress") return "new";
  return null;
}

export interface RepairActions {
  advance: boolean;
  stepBack: boolean;
  cancel: boolean;
  restore: boolean;
  delete: boolean;
  addParts: boolean;
  editDone: boolean;
}

export function repairActions(
  r: {
    status: RepairStage;
    kind: RepairKind;
    /** Живые (не убранные) запчасти. */
    liveParts: number;
    /** Складские запчасти, которые когда-либо списывались (в том числе убранные). */
    stockPartsEver: number;
    isMine: boolean;
  },
  rights: { maintenanceEdit: boolean },
): RepairActions {
  const m = rights.maintenanceEdit;
  const emptyNew = r.status === "new" && r.liveParts === 0;
  // Было складское списание — удалять нельзя ни в каком виде: журнал склада ссылается на
  // запчасть, ремонт отменяют (248).
  const neverStocked = r.stockPartsEver === 0;
  const recordedDone = r.kind === "recorded" && r.status === "done";
  return {
    advance: m && nextStage(r.status) !== null,
    stepBack: m && prevStage(r.status, r.kind) !== null,
    cancel: m && (r.status === "new" || r.status === "in_progress" || recordedDone),
    // Отменённую записанную работу не вернуть: в «Новый» она не была.
    restore: m && r.status === "cancelled" && r.kind !== "recorded",
    // Исключение из «мастерская — право maintenance»: автор убирает свою пустую
    // заготовку (спек 4.5). Записанную работу удаляет только мастер.
    delete: neverStocked && ((emptyNew && (m || r.isMine)) || (m && recordedDone)),
    addParts: m && (r.status === "in_progress" || r.status === "done"),
    editDone: m && r.status === "done",
  };
}

/**
 * Статус машины по её незакрытым ремонтам — зеркало `repair_sync_vehicle_status`.
 * Есть «в работе» → «В ремонте», иначе «Сломана». Ремонтов нет → статус до
 * ремонта; если он сам был «Сломана»/«В ремонте» — «На базе».
 */
export function vehicleStatusFor(open: { status: RepairStage }[], before: VehicleStatus): VehicleStatus {
  if (open.length > 0) {
    return open.some((r) => r.status === "in_progress") ? "in_maintenance" : "out_of_service";
  }
  return before === "out_of_service" || before === "in_maintenance" ? "at_base" : before;
}
