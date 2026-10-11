// Клиентская оболочка форм на странице списка ремонтов: колбэки (onDone, onCancel) нельзя
// передать из серверного слота, поэтому навигацию после сохранения держит этот компонент.
"use client";

import { useRouter } from "next/navigation";
import type { ServicePlanItem, VehicleServicePoint } from "@/types/database";
import type { StockPartOption } from "@/lib/workshop/repair-ui";
import { RecordDoneForm } from "./record-done-form";
import { RepairNewForm, type RepairFormVehicle } from "./repair-new-form";

export function RepairFormsHost({
  open,
  defaultVehicleId,
  vehicles,
  planItems,
  points,
  stock,
  orgToday,
}: {
  open: "new" | "recorded";
  defaultVehicleId?: string;
  vehicles: RepairFormVehicle[];
  planItems: ServicePlanItem[];
  points: VehicleServicePoint[];
  stock: StockPartOption[];
  orgToday: string;
}) {
  const router = useRouter();
  const toList = () => router.replace("/workshop/repairs");
  const toRepair = (id: string) => router.push(`/workshop/repairs/${id}`);
  return open === "new" ? (
    <RepairNewForm vehicleId={defaultVehicleId} vehicles={vehicles} onDone={toRepair} onCancel={toList} />
  ) : (
    <RecordDoneForm
      vehicleId={defaultVehicleId}
      vehicles={vehicles}
      planItems={planItems}
      points={points}
      stock={stock}
      orgToday={orgToday}
      onDone={toRepair}
      onCancel={toList}
    />
  );
}
