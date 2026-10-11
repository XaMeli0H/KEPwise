"use client";

// Формы ремонта шторкой в самой карточке машины (спек 2026-10-11 § 3.3): «Добавить ремонт»
// (`?repair=1`) и «Записать выполненную работу» (`?recorded=1`). Диспетчер без права на
// мастерскую остаётся там, куда у него есть доступ: после сохранения — обратно в карточку,
// где виден блок «Открытый ремонт» или строка в истории. Машина задана и не выбирается.
import { useEffect, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import type { ServicePlanItem, VehicleServicePoint } from "@/types/database";
import type { StockPartOption } from "@/lib/workshop/repair-ui";
import { RecordDoneForm } from "@/components/workshop/record-done-form";
import { RepairNewForm, type RepairFormVehicle } from "@/components/workshop/repair-new-form";

const subscribeNoop = () => () => {};

export function VehicleRepairSheet({
  kind,
  vehicle,
  hasOpenRepair,
  planItems,
  points,
  stock,
  basePath,
  orgToday,
}: {
  kind: "new" | "recorded";
  /** Машина самой карточки: форма её не выбирает. */
  vehicle: RepairFormVehicle;
  /** Для предупреждения «у машины уже есть открытый ремонт» (завести всё равно можно). */
  hasOpenRepair: boolean | undefined;
  /** Только для «recorded»: регламент фирмы, точки машины, склад. */
  planItems: ServicePlanItem[];
  points: VehicleServicePoint[];
  stock: StockPartOption[];
  /** Карточка без `?repair=1` / `?recorded=1`. */
  basePath: string;
  /** Сегодня в поясе фирмы (с сервера): дата работы по умолчанию и верхняя граница формы. */
  orgToday: string;
}) {
  const router = useRouter();
  const mounted = useSyncExternalStore(subscribeNoop, () => true, () => false);
  // Тап по фону шторку НЕ закрывает: длинная форма с запчастями пропала бы со всем введённым.
  // Закрывает кнопка «Отмена» внутри формы.
  const close = () => router.replace(basePath);
  const done = () => {
    router.replace(basePath);
    router.refresh();
  };

  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  if (!mounted) return null;
  return createPortal(
    <div className="fixed inset-0 z-[70] flex h-[100dvh] items-end justify-center bg-black/60" role="dialog" aria-modal="true">
      <div
        className="max-h-[92dvh] w-full max-w-lg overflow-y-auto rounded-t-3xl border border-border p-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-[0_-12px_40px_rgba(0,0,0,.6)]"
        style={{ background: "var(--card)" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mx-auto mb-3 h-1 w-9 rounded-full bg-border" />
        {kind === "new" ? (
          <RepairNewForm
            vehicleId={vehicle.vehicleId}
            vehicles={[vehicle]}
            hasOpenRepair={hasOpenRepair}
            onDone={done}
            onCancel={close}
          />
        ) : (
          <RecordDoneForm
            vehicleId={vehicle.vehicleId}
            vehicles={[vehicle]}
            planItems={planItems}
            points={points}
            stock={stock}
            orgToday={orgToday}
            onDone={done}
            onCancel={close}
          />
        )}
      </div>
    </div>,
    document.body,
  );
}
