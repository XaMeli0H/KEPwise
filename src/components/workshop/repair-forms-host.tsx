// Клиентская оболочка формы на странице списка ремонтов: колбэки (onDone, onCancel) нельзя
// передать из серверного слота, поэтому навигацию после сохранения держит этот компонент.
"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { useLeave } from "@/components/layout/use-leave";
import { closeFormHref } from "@/lib/workshop/repairs-list";
import type { ServicePlanItem, VehicleServicePoint } from "@/types/database";
import type { StockPartOption } from "@/lib/workshop/repair-ui";
import { RepairAddForm } from "./repair-add-form";
import type { RepairFormVehicle } from "./repair-new-form";

export function RepairFormsHost({
  defaultVehicleId,
  vehicles,
  planItems,
  points,
  stock,
  orgToday,
  timezone,
}: {
  defaultVehicleId?: string;
  vehicles: RepairFormVehicle[];
  planItems: ServicePlanItem[];
  points: VehicleServicePoint[];
  stock: StockPartOption[];
  orgToday: string;
  timezone?: string | null;
}) {
  const leave = useLeave();
  const pathname = usePathname();
  const params = useSearchParams();
  // «Отмена» закрывает форму, а не сбрасывает список: фильтры из адреса остаются.
  // «Отмена» — шаг назад по истории (владелец 16.10): форму открыли переходом из списка,
  // и replace оставлял в истории два одинаковых списка — первый «Назад» будто не работал.
  // Открыли по прямой ссылке (истории нет) — закрываем заменой адреса, как раньше.
  const toList = () => leave.back(closeFormHref(pathname, params.toString()));
  // Сохранили — карточка ремонта ВМЕСТО формы (17.10): с push под карточкой оставалась
  // форма, и «Назад» с новой карточки открывал «Добавить ремонт» заново.
  const toRepair = (id: string) => leave.to(`/workshop/repairs/${id}`);
  // Слот рисует форму только при праве на правку мастерской — галочка «Работа уже сделана» есть.
  return (
    <RepairAddForm
      vehicleId={defaultVehicleId}
      vehicles={vehicles}
      canRecordWork
      planItems={planItems}
      points={points}
      stock={stock}
      orgToday={orgToday}
      timezone={timezone}
      onDone={toRepair}
      onCancel={toList}
    />
  );
}
