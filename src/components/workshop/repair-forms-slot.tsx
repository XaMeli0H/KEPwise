import type { RepairVehicle } from "@/lib/maintenance/query";

export interface RepairFormsSlotProps {
  /** Какую форму открыть: «Добавить ремонт» (?new=1) или «Записать выполненную работу» (?recorded=1). */
  open: "new" | "recorded" | null;
  /** Машина из ?vehicle= — подставляется в форму. */
  defaultVehicleId?: string;
  /** Машины фирмы, у которых уже есть ремонты (для выбора в форме). */
  vehicles: RepairVehicle[];
}

// Task 8 наполняет этот слот формами «новый ремонт» и «записать выполненную работу».
export function RepairFormsSlot(props: RepairFormsSlotProps): null {
  void props;
  return null;
}
