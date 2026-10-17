"use client";

// Форма ремонта шторкой в самой карточке машины (спек 2026-10-11 § 3.3): «Добавить ремонт»
// (`?repair=1`); у кого есть право мастерской — с галочкой «Работа уже сделана» (17.10).
// Диспетчер без права на мастерскую остаётся там, куда у него есть доступ: после сохранения —
// обратно в карточку, где виден блок «Открытый ремонт» или строка в истории. Машина задана.
import { useEffect, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { useLeave } from "@/components/layout/use-leave";
import type { ServicePlanItem, VehicleServicePoint } from "@/types/database";
import type { StockPartOption } from "@/lib/workshop/repair-ui";
import { RepairAddForm } from "@/components/workshop/repair-add-form";
import type { RepairFormVehicle } from "@/components/workshop/repair-new-form";

const subscribeNoop = () => () => {};

export function VehicleRepairSheet({
  vehicle,
  hasOpenRepair,
  canRecordWork,
  planItems,
  points,
  stock,
  basePath,
  orgToday,
  timezone,
}: {
  /** Часовой пояс компании — для времени показания трекера. */
  timezone?: string | null;
  /** Машина самой карточки: форма её не выбирает. */
  vehicle: RepairFormVehicle;
  /** Для предупреждения «у машины уже есть открытый ремонт» (завести всё равно можно). */
  hasOpenRepair: boolean | undefined;
  /** Право отметить «Работа уже сделана» (мастерская фирмы на правку). */
  canRecordWork: boolean;
  /** Для режима «Работа уже сделана»: регламент фирмы, точки машины, склад. */
  planItems: ServicePlanItem[];
  points: VehicleServicePoint[];
  stock: StockPartOption[];
  /** Карточка без `?repair=1`. */
  basePath: string;
  /** Сегодня в поясе фирмы (с сервера): дата работы по умолчанию и верхняя граница формы. */
  orgToday: string;
}) {
  const leave = useLeave();
  const mounted = useSyncExternalStore(subscribeNoop, () => true, () => false);
  // Тап по фону шторку НЕ закрывает: длинная форма с запчастями пропала бы со всем введённым.
  // Закрывает кнопка «Отмена» внутри формы.
  // Шторка открыта переходом (?repair=1) — закрывает её шаг назад, а не replace (17.10).
  const close = () => leave.back(basePath);
  const done = () => leave.back(basePath, { refresh: true });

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
        <RepairAddForm
          vehicleId={vehicle.vehicleId}
          vehicles={[vehicle]}
          hasOpenRepair={hasOpenRepair}
          canRecordWork={canRecordWork}
          planItems={planItems}
          points={points}
          stock={stock}
          orgToday={orgToday}
          timezone={timezone}
          onDone={done}
          onCancel={close}
        />
      </div>
    </div>,
    document.body,
  );
}
