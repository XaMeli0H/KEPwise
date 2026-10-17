// Форма «Добавить ремонт» (спек 3.4, «Новый»): машина, пробег (обязателен), суть, причина.
// Переиспользуется карточкой машины (Task 9): там `vehicles` — одна эта машина, `onDone` закрывает шторку.
"use client";

import { useState, type ReactNode } from "react";
import { useGuardedSubmit } from "@/lib/hooks/use-guarded-submit";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { formatNumber } from "@/lib/i18n/datetime";
import { createRepair } from "@/lib/actions/repairs";
import { TrackerOdometerNote } from "@/components/fleet/tracker-odometer-note";
import { filledFlag, initialOdometerValue } from "@/lib/telematics/tracker-note";
import { localToday } from "@/lib/i18n/local-date";
import type { OdometerPrefill } from "@/lib/telematics/odometer-prefill";
import { Combobox, type ComboboxOption } from "@/components/ui/combobox";
import { Spinner } from "@/components/ui/spinner";
import type { RepairCause, VehicleStatus } from "@/types/database";
import { REPAIR_CAUSE_KEY, REPAIR_CAUSES } from "@/lib/workshop/repair-cause";
import { fieldCls, labelCls } from "./repair-done-fields";

/** Машина в выборе формы: хватает полей `RepairVehicle` из `getRepairVehicles`. */
export type RepairFormVehicle = {
  vehicleId: string;
  plateNumber: string;
  make: string;
  model: string;
  year: number | null;
  currentOdometer: number;
  /** Статус машины: без явного `hasOpenRepair` по нему выводится предупреждение. */
  status?: VehicleStatus;
  /** Показание трекера: подставляется в пробег, если свежее и правдоподобное. */
  prefill?: OdometerPrefill;
};

/** Пробег-подсказка в поле: неизвестный пробег (0) — пустое поле, ноль не показание. */
export const odometerHint = (km: number) => (km > 0 ? String(km) : "");

export const vehicleText = (v: Pick<RepairFormVehicle, "plateNumber" | "make" | "model">) =>
  [v.plateNumber, [v.make, v.model].filter(Boolean).join(" ")].filter(Boolean).join(" · ");

/** Выбор машины: фиксированная (пришла из карточки машины/адреса) или поле, под которым сразу список парка. */
export function VehiclePicker({
  vehicles,
  value,
  onChange,
  locked,
}: {
  vehicles: RepairFormVehicle[];
  value: string;
  onChange: (id: string) => void;
  locked: boolean;
}) {
  const { t } = useI18n();
  const current = vehicles.find((v) => v.vehicleId === value);
  if (vehicles.length === 0) return <p className="text-sm text-muted-foreground">{t("repairNoVehicles")}</p>;
  if (locked && current) {
    return (
      <label className={labelCls}>
        {t("repairVehicle")}
        <input value={vehicleText(current)} className={`${fieldCls} opacity-70`} disabled readOnly />
      </label>
    );
  }
  // Госномер ищется и слитно: «bkep1016» находит «B-KEP 1016».
  const options: ComboboxOption[] = vehicles.map((v) => {
    const label = vehicleText(v);
    return {
      value: v.vehicleId,
      label,
      searchText: `${label} ${v.plateNumber.replace(/[^\p{L}\p{N}]/gu, "")}`.toLowerCase(),
    };
  });
  return (
    <div className={labelCls}>
      <span>{t("repairVehicle")}</span>
      <div className="text-foreground">
        <Combobox options={options} value={value} onChange={onChange} placeholder={t("repairVehicleSearch")} />
      </div>
    </div>
  );
}

/** Стартовая машина формы: заданная (заблокированная), выбранная в другом режиме, единственная. */
export function initialVehicle(vehicles: RepairFormVehicle[], vehicleId?: string, initialVehicleId?: string) {
  return (
    vehicles.find((v) => v.vehicleId === vehicleId) ??
    vehicles.find((v) => v.vehicleId === initialVehicleId) ??
    (vehicles.length === 1 ? vehicles[0] : undefined)
  );
}

/** Ремонт заводят на машину: без машин в автопарке вместо формы — объяснение. */
export function NoVehicles({ onCancel }: { onCancel?: () => void }) {
  const { t } = useI18n();
  return (
    <div className="space-y-3 rounded-2xl bg-card p-4 shadow-sm">
      <p className="text-sm text-muted-foreground">{t("repairNoVehiclesHint")}</p>
      {onCancel && (
        <button type="button" onClick={onCancel} className="min-h-11 rounded-xl border border-border bg-background px-4 text-sm">
          {t("cancel")}
        </button>
      )}
    </div>
  );
}

export function RepairNewForm({
  vehicleId,
  initialVehicleId,
  onVehicleChange,
  modeToggle,
  vehicles,
  hasOpenRepair,
  timezone,
  onDone,
  onCancel,
}: {
  /** Часовой пояс компании — для времени показания трекера. */
  timezone?: string | null;
  /** Машина задана заранее (адрес, карточка машины) — выбор заблокирован. */
  vehicleId?: string;
  /** Машина, уже выбранная в соседнем режиме формы (`RepairAddForm`), — выбор открыт. */
  initialVehicleId?: string;
  /** Сообщает выбор машины наружу: при переключении режима он не теряется. */
  onVehicleChange?: (id: string) => void;
  /** Галочка «Работа уже сделана» под заголовком (только у кого есть право записать работу). */
  modeToggle?: ReactNode;
  vehicles: RepairFormVehicle[];
  /** У выбранной машины уже есть открытый ремонт (знает карточка машины): предупреждаем, не запрещаем. */
  hasOpenRepair?: boolean;
  /** Ремонт заведён: `id` нового ремонта. */
  onDone: (repairId: string) => void;
  onCancel?: () => void;
}) {
  const { t, tf, tError, locale } = useI18n();
  const [pending, start] = useGuardedSubmit();
  const initial = initialVehicle(vehicles, vehicleId, initialVehicleId);
  const [selected, setSelected] = useState(initial?.vehicleId ?? "");
  // Правка человека; пока её нет, пробег — подстановка с трекера или текущий (без даты события: ремонт заводят сегодня).
  const [odometerEdit, setOdometerEdit] = useState<string | null>(null);
  const [description, setDescription] = useState("");
  // Причина обязательна и без подстановки (263): человек выбирает сам, иначе всё станет «Ремонтом».
  const [cause, setCause] = useState<RepairCause | "">("");
  const [error, setError] = useState<string | null>(null);

  const vehicle = vehicles.find((v) => v.vehicleId === selected);
  // Пробег подсказываем показанием трекера или текущим, но человек вправе вписать свой: его проверяет база.
  const odometer =
    odometerEdit ??
    (vehicle ? initialOdometerValue(vehicle.prefill, odometerHint(vehicle.currentOdometer), null, localToday()) : "");

  const pickVehicle = (id: string) => {
    setSelected(id);
    onVehicleChange?.(id);
    setOdometerEdit(null);
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const km = Number(odometer);
    if (!vehicle || !description.trim() || odometer === "" || !Number.isFinite(km) || km <= 0) {
      setError(vehicle ? tError("errFieldMissing") : t("repairPickVehicle"));
      return;
    }
    if (km < vehicle.currentOdometer) {
      setError(tError("repair_odometer_below_current"));
      return;
    }
    if (!cause) {
      setError(t("repairPickCause"));
      return;
    }
    setError(null);
    start(async () => {
      try {
        const { id } = await createRepair({
          vehicleId: vehicle.vehicleId,
          odometer: Math.round(km),
          description: description.trim(),
          cause,
          trackerToken: vehicle.prefill?.token,
          trackerFilled: filledFlag(vehicle.prefill, odometer),
        });
        onDone(id);
      } catch (err) {
        setError(tError(errorCode(err)));
      }
    });
  };

  // Фирма без машин: форму не показываем — её нельзя сохранить; говорим, чего не хватает.
  if (vehicles.length === 0) return <NoVehicles onCancel={onCancel} />;

  return (
    <form onSubmit={submit} className="space-y-3 rounded-2xl bg-card p-4 shadow-sm">
      {/* С галочкой «Работа уже сделана» заголовок общий для обоих режимов — «Добавить ремонт». */}
      <h2 className="text-base font-semibold">{t(modeToggle ? "repairAdd" : "repairNewTitle")}</h2>
      {modeToggle}
      <VehiclePicker
        vehicles={vehicles}
        value={selected}
        onChange={pickVehicle}
        locked={Boolean(vehicleId) && vehicles.some((v) => v.vehicleId === vehicleId)}
      />
      {(hasOpenRepair ?? false) && (
        <p role="status" className="rounded-xl border border-warning/50 bg-warning/10 p-3 text-sm">
          {t("repairOpenExists")}
        </p>
      )}
      {/* Список ремонтов не знает об открытых ремонтах машины — судим по её статусу. */}
      {hasOpenRepair === undefined && vehicle?.status && (vehicle.status === "out_of_service" || vehicle.status === "in_maintenance") && (
        <p role="status" className="rounded-xl border border-warning/50 bg-warning/10 p-3 text-sm">
          {t("repairVehicleBusy")}
        </p>
      )}
      <label className={labelCls}>
        {t("repairDescription")}
        <input
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          className={fieldCls}
          required
          maxLength={2000}
        />
      </label>
      <div className="grid grid-cols-2 gap-3">
        <label className={labelCls}>
          {t("odometer")} (km)
          <input
            type="number"
            min="0"
            step="1"
            inputMode="numeric"
            value={odometer}
            onChange={(e) => setOdometerEdit(e.target.value)}
            className={fieldCls}
            required
          />
        </label>
        <label className={labelCls}>
          {t("repairCause")}
          <select
            value={cause}
            onChange={(e) => setCause(e.target.value as RepairCause | "")}
            className={fieldCls}
            required
          >
            <option value="" disabled>
              {t("repairCausePick")}
            </option>
            {REPAIR_CAUSES.map((c) => (
              <option key={c} value={c}>
                {t(REPAIR_CAUSE_KEY[c])}
              </option>
            ))}
          </select>
        </label>
      </div>
      {vehicle && (
        <TrackerOdometerNote
          prefill={vehicle.prefill}
          value={odometer}
          currentOdometer={vehicle.currentOdometer}
          eventDate={null}
          today={localToday()}
          timezone={timezone}
        />
      )}
      {vehicle && (
        <p className="text-xs text-muted-foreground">
          {vehicle.currentOdometer > 0
            ? tf("repairOdometerCurrent", { n: formatNumber(vehicle.currentOdometer, locale) })
            : t("repairOdometerUnknown")}
        </p>
      )}
      <p className="text-xs text-muted-foreground">{t("repairNewHint")}</p>
      {error && <p className="text-sm text-danger">{error}</p>}
      <div className="flex gap-2">
        {onCancel && (
          <button
            type="button"
            onClick={onCancel}
            disabled={pending}
            className="min-h-12 flex-1 rounded-xl border border-border bg-background px-3 text-sm font-medium disabled:opacity-50"
          >
            {t("cancel")}
          </button>
        )}
        <button
          type="submit"
          disabled={pending}
          aria-busy={pending || undefined}
          className="inline-flex min-h-12 flex-[2] items-center justify-center gap-2 rounded-xl bg-accent px-3 text-sm font-semibold text-accent-foreground transition-transform duration-100 active:scale-[0.98] disabled:opacity-50"
        >
          {pending && <Spinner />}
          {t("repairCreate")}
        </button>
      </div>
    </form>
  );
}
