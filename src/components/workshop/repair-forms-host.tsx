// Клиентская оболочка форм на странице списка ремонтов: колбэки (onDone, onCancel) нельзя
// передать из серверного слота, поэтому навигацию после сохранения держит этот компонент.
"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { closeFormHref } from "@/lib/workshop/repairs-list";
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
  const pathname = usePathname();
  const params = useSearchParams();
  // «Отмена» закрывает форму, а не сбрасывает список: фильтры из адреса остаются.
  const toList = () => router.replace(closeFormHref(pathname, params.toString()), { scroll: false });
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
