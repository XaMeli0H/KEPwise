// «Добавить ремонт» с галочкой «Работа уже сделана» (решение владельца 17.10, вариант B).
// Без галочки — обычный новый ремонт (машина → «Сломана»). С галочкой — уже сделанная работа
// (счёт сервиса за прошлый месяц): своя дата и пробег в прошлом, запись сразу «Завершён»,
// статус машины не трогается (`recordDoneWork`). Галочку видит только тот, кто вправе записать
// работу (мастерская фирмы на правку); у диспетчера автопарка — обычная форма без неё.
// Выбранная машина при переключении режима сохраняется.
"use client";

import { useState } from "react";
import { useI18n } from "@/lib/i18n/context";
import type { ServicePlanItem, VehicleServicePoint } from "@/types/database";
import type { StockPartOption } from "@/lib/workshop/repair-ui";
import { RecordDoneForm } from "./record-done-form";
import { RepairNewForm, type RepairFormVehicle } from "./repair-new-form";

export function RepairAddForm({
  vehicleId,
  vehicles,
  hasOpenRepair,
  canRecordWork,
  planItems,
  points,
  stock,
  orgToday,
  timezone,
  onDone,
  onCancel,
}: {
  /** Часовой пояс компании — для времени показания трекера. */
  timezone?: string | null;
  /** Машина задана заранее (адрес, карточка машины) — выбор заблокирован. */
  vehicleId?: string;
  vehicles: RepairFormVehicle[];
  /** Знает карточка машины: предупреждение «уже есть открытый ремонт» в обычном режиме. */
  hasOpenRepair?: boolean;
  /** Право записать уже сделанную работу (мастерская фирмы на правку): без него галочки нет. */
  canRecordWork: boolean;
  /** Для режима «Работа уже сделана»: регламент фирмы, точки машин, склад. */
  planItems: ServicePlanItem[];
  points: VehicleServicePoint[];
  stock: StockPartOption[];
  /** Сегодня в поясе фирмы (с сервера): дата работы по умолчанию и верхняя граница. */
  orgToday: string;
  onDone: (repairId: string) => void;
  onCancel?: () => void;
}) {
  const { t } = useI18n();
  const [alreadyDone, setAlreadyDone] = useState(false);
  const [picked, setPicked] = useState<string | undefined>(undefined);

  if (!canRecordWork) {
    return (
      <RepairNewForm
        vehicleId={vehicleId}
        vehicles={vehicles}
        hasOpenRepair={hasOpenRepair}
        timezone={timezone}
        onDone={onDone}
        onCancel={onCancel}
      />
    );
  }

  const modeToggle = (
    <label className="flex min-h-12 items-start gap-3 rounded-xl border border-border bg-background px-3 py-2">
      <input
        type="checkbox"
        name="alreadyDone"
        checked={alreadyDone}
        onChange={(e) => setAlreadyDone(e.target.checked)}
        className="mt-0.5 size-5 shrink-0 accent-[var(--accent)]"
      />
      <span className="min-w-0 text-sm">
        <span className="font-medium">{t("repairAlreadyDone")}</span>
        <span className="block text-xs text-muted-foreground">{t("repairAlreadyDoneHint")}</span>
      </span>
    </label>
  );

  return alreadyDone ? (
    <RecordDoneForm
      vehicleId={vehicleId}
      initialVehicleId={picked}
      onVehicleChange={setPicked}
      modeToggle={modeToggle}
      vehicles={vehicles}
      planItems={planItems}
      points={points}
      stock={stock}
      orgToday={orgToday}
      timezone={timezone}
      onDone={onDone}
      onCancel={onCancel}
    />
  ) : (
    <RepairNewForm
      vehicleId={vehicleId}
      initialVehicleId={picked}
      onVehicleChange={setPicked}
      modeToggle={modeToggle}
      vehicles={vehicles}
      hasOpenRepair={hasOpenRepair}
      timezone={timezone}
      onDone={onDone}
      onCancel={onCancel}
    />
  );
}
