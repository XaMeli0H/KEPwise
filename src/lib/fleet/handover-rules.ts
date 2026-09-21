// src/lib/fleet/handover-rules.ts — что можно и чего нельзя при передаче авто.
//
// Правила живут отдельно от действия и от мастера, потому что нужны обоим:
// мастер гасит кнопку и объясняет причину, действие проверяет ещё раз — его
// зовут и мимо формы. Разойтись они не могут: функция одна.
//
// База ловит из этого немногое. Уникальный индекс vehicles_unique_active_driver
// не даёт одному водителю две машины — но НЕ мешает выдать чужую машину: у неё
// просто сменится владелец, и прежний водитель молча останется без машины и без
// акта возврата. Это и есть главная причина, по которой правила здесь.
import type { HandoverMode } from "./handover";

export type HandoverBlock =
  | "vehicle_archived"
  | "employee_archived"
  | "employee_has_vehicle"
  | "vehicle_taken"
  | "not_assigned_to_employee"
  | "vehicle_free"
  | "same_person_signs"
  | "odometer_invalid";

export type HandoverWarning = "odometer_back";

export interface HandoverCheckInput {
  mode: HandoverMode;
  vehicle: {
    id: string;
    is_archived: boolean;
    assigned_employee_id: string | null;
    current_odometer: number;
  };
  employee: {
    id: string;
    archived_at: string | null;
    /** Машина, закреплённая за сотрудником сейчас; null — свободен. */
    assigned_vehicle_id: string | null;
  };
  odometerKm: number;
  /** Сотрудник, расписывающийся со стороны фирмы; null — подписи фирмы нет. */
  companySignerEmployeeId?: string | null;
}

/** Столько километров одна машина не проедет за свою жизнь. */
const MAX_ODOMETER = 5_000_000;

/**
 * Все препятствия и все сомнения разом — не первое попавшееся. Человеку нужно
 * увидеть весь список, иначе он чинит по одному и возвращается снова и снова.
 */
export function checkHandover(input: HandoverCheckInput): {
  blocks: HandoverBlock[];
  warnings: HandoverWarning[];
} {
  const { mode, vehicle, employee, odometerKm, companySignerEmployeeId } = input;
  const blocks: HandoverBlock[] = [];
  const warnings: HandoverWarning[] = [];

  // Архив мешает только выдаче. Забрать машину у уволенного или снять
  // закрепление с архивной машины нужно уметь всегда — иначе она останется
  // числиться за тем, кого уже нет, и снять её будет нечем.
  if (mode === "issue") {
    if (vehicle.is_archived) blocks.push("vehicle_archived");
    if (employee.archived_at) blocks.push("employee_archived");
    // Своя же машина — это не выдача, а повтор; ловится как «уже есть машина»,
    // и второй причины «машина занята» человек не увидит: она бы только путала.
    if (employee.assigned_vehicle_id) blocks.push("employee_has_vehicle");
    if (vehicle.assigned_employee_id && vehicle.assigned_employee_id !== employee.id) {
      blocks.push("vehicle_taken");
    }
  } else {
    if (!vehicle.assigned_employee_id) blocks.push("vehicle_free");
    else if (vehicle.assigned_employee_id !== employee.id) blocks.push("not_assigned_to_employee");
  }

  // Один человек по обе стороны акта — передача самому себе, подпись ничего не
  // доказывает. Запрещаем в обоих направлениях.
  if (companySignerEmployeeId && companySignerEmployeeId === employee.id) {
    blocks.push("same_person_signs");
  }

  // Ноль — не показание, а пустое поле: акт пишет точку журнала пробега, и «0 км»
  // становится показанием месяца — расход за этот месяц посчитать уже нельзя
  // (найдено на проде 21.09, тот же запрет в действии и check-констрейнтом в 169).
  if (!Number.isFinite(odometerKm) || Math.round(odometerKm) <= 0 || odometerKm > MAX_ODOMETER) {
    blocks.push("odometer_invalid");
  } else if (odometerKm < vehicle.current_odometer) {
    // Одометр назад не крутится, но в базе могла быть опечатка — решает человек.
    warnings.push("odometer_back");
  }

  return { blocks, warnings };
}

/**
 * Подписи причин. Живут рядом с самими причинами, а не в компоненте: добавил
 * запрет — тест тут же требует к нему объяснение. Молчаливого «нельзя» без
 * причины в интерфейсе быть не должно.
 */
export const HANDOVER_BLOCK_KEY: Record<HandoverBlock, string> = {
  vehicle_archived: "hoBlockVehicleArchived",
  employee_archived: "hoBlockEmployeeArchived",
  employee_has_vehicle: "hoBlockEmployeeHasVehicle",
  vehicle_taken: "hoBlockVehicleTaken",
  not_assigned_to_employee: "hoBlockNotAssigned",
  vehicle_free: "hoBlockVehicleFree",
  same_person_signs: "hoBlockSamePerson",
  odometer_invalid: "hoBlockOdometer",
};

export const HANDOVER_WARNING_KEY: Record<HandoverWarning, string> = {
  odometer_back: "hoWarnOdometerBack",
};
