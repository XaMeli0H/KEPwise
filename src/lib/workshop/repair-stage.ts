// Этапы ремонта и права на действия — ЧИСТАЯ логика. Без I/O.
// Зеркало функций базы (repair_set_stage, repair_cancel, repair_delete,
// repair_sync_vehicle_status): база решает по-настоящему, это — чтобы экран не
// предлагал кнопку, которая закончится отказом.
import type { VehicleStatus } from "@/types/database";

/** Этап ремонта (247, enum repair_stage). Объявлен здесь один раз; `@/types/database` переэкспортирует. */
export type RepairStage = "new" | "in_progress" | "done" | "cancelled";
/** repair — настоящий ремонт; recorded — «записать выполненную работу» (сразу завершён). */
export type RepairKind = "repair" | "recorded";

/** Открытые этапы: ремонт ещё не завершён и не отменён. Один список для запросов и «Обзора». */
export const OPEN_STAGES = ["new", "in_progress"] as const satisfies readonly RepairStage[];

export function isOpenStage(stage: RepairStage): boolean {
  return (OPEN_STAGES as readonly RepairStage[]).includes(stage);
}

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
  /** «Убрать» у запчасти: кроме отменённого и завершённого ремонта (тот закрыт, 253). */
  removeParts: boolean;
  /** «Внести цену» у запчасти «цена неизвестна»: кроме отменённого — это деньги, они правятся и у закрытого. */
  setPartPrice: boolean;
  /** Правка записанной работы на месте (шага назад у неё нет). */
  editDone: boolean;
  /** «Поправить счёт и стоимость» у закрытого завершённого ремонта: деньги и бумаги, без шага назад. */
  editMoney: boolean;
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
    /** Машина в архиве или передана в связанную фирму: ремонт движется только к закрытию (248). */
    vehicleArchived: boolean;
  },
  rights: { maintenanceEdit: boolean },
): RepairActions {
  const m = rights.maintenanceEdit;
  const emptyNew = r.status === "new" && r.liveParts === 0;
  // Было складское списание — удалять нельзя ни в каком виде: журнал склада ссылается на
  // запчасть, ремонт отменяют (248).
  const neverStocked = r.stockPartsEver === 0;
  const recordedDone = r.kind === "recorded" && r.status === "done";
  const closedDone = r.kind === "repair" && r.status === "done";
  // Отменённую записанную работу не вернуть — остаётся удалить: у базы проверка этапа
  // стоит только на настоящем ремонте (repair_delete).
  const recordedCancelled = r.kind === "recorded" && r.status === "cancelled";
  // Архивную машину шаг назад и возврат из отмены снова «сломали» бы: база отвечает
  // repair_vehicle_archived. Вперёд, отмена, удаление и запчасти — как обычно. Завершённый
  // ремонт на такой машине не правится вовсе: он закрыт (253), а шага назад нет.
  const reopen = !r.vehicleArchived;
  return {
    advance: m && nextStage(r.status) !== null,
    stepBack: m && reopen && prevStage(r.status, r.kind) !== null,
    cancel: m && (r.status === "new" || r.status === "in_progress" || recordedDone),
    // Отменённую записанную работу не вернуть: в «Новый» она не была.
    restore: m && reopen && r.status === "cancelled" && r.kind !== "recorded",
    // Исключение из «мастерская — право maintenance»: автор убирает свою пустую
    // заготовку (спек 4.5). Записанную работу удаляет только мастер.
    delete: neverStocked && ((emptyNew && (m || r.isMine)) || (m && (recordedDone || recordedCancelled))),
    // Завершённый ремонт закрыт (253, решение владельца 11.10): запчасти и данные правят
    // после шага назад. Записанная работа шага назад не имеет — она правится на месте.
    addParts: m && (r.status === "in_progress" || recordedDone),
    // Шире, чем addParts: у нового ремонта, вернувшегося из работы, запчасти остаются, и пока
    // их не уберёшь, его не удалить (repair_not_empty) — без этой кнопки это тупик.
    removeParts: m && r.status !== "cancelled" && !closedDone,
    setPartPrice: m && r.status !== "cancelled",
    editDone: m && recordedDone,
    // Счёт приходит позже работы: стоимость, сервис, № счёта и гарантию правят на месте (253),
    // и на архивной машине тоже — шага назад там нет.
    editMoney: m && closedDone,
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
