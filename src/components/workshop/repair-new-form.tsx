// Форма «Добавить ремонт» (спек 3.4, «Новый»): машина, пробег (обязателен), суть, причина.
// Переиспользуется карточкой машины (Task 9): там `vehicles` — одна эта машина, `onDone` закрывает шторку.
"use client";

import { useState } from "react";
import { useGuardedSubmit } from "@/lib/hooks/use-guarded-submit";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { formatNumber } from "@/lib/i18n/datetime";
import { createRepair } from "@/lib/actions/repairs";
import { Spinner } from "@/components/ui/spinner";
import type { RepairCause, VehicleStatus } from "@/types/database";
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
};

export const vehicleText = (v: Pick<RepairFormVehicle, "plateNumber" | "make" | "model">) =>
  [v.plateNumber, [v.make, v.model].filter(Boolean).join(" ")].filter(Boolean).join(" · ");

/** Выбор машины: фиксированная (пришла из карточки машины/адреса) или поиск + список. */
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
  const [search, setSearch] = useState("");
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
  const q = search.trim().toLowerCase();
  const list = vehicles.filter((v) => !q || vehicleText(v).toLowerCase().includes(q) || v.vehicleId === value);
  return (
    <div className="space-y-2">
      <label className={labelCls}>
        {t("repairVehicle")}
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={t("repairVehicleSearch")}
          className={fieldCls}
        />
      </label>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-label={t("repairVehicle")}
        className={fieldCls}
        required
      >
        <option value="" disabled>
          {t("repairPickVehicle")}
        </option>
        {list.map((v) => (
          <option key={v.vehicleId} value={v.vehicleId}>
            {vehicleText(v)}
          </option>
        ))}
      </select>
    </div>
  );
}

export function RepairNewForm({
  vehicleId,
  vehicles,
  hasOpenRepair,
  onDone,
  onCancel,
}: {
  /** Машина задана заранее (адрес, карточка машины) — выбор заблокирован. */
  vehicleId?: string;
  vehicles: RepairFormVehicle[];
  /** У выбранной машины уже есть открытый ремонт (знает карточка машины): предупреждаем, не запрещаем. */
  hasOpenRepair?: boolean;
  /** Ремонт заведён: `id` нового ремонта. */
  onDone: (repairId: string) => void;
  onCancel?: () => void;
}) {
  const { t, tf, tError, locale } = useI18n();
  const [pending, start] = useGuardedSubmit();
  const initial = vehicles.find((v) => v.vehicleId === vehicleId) ?? (vehicles.length === 1 ? vehicles[0] : undefined);
  const [selected, setSelected] = useState(initial?.vehicleId ?? "");
  const [odometer, setOdometer] = useState(initial ? String(initial.currentOdometer) : "");
  const [description, setDescription] = useState("");
  const [cause, setCause] = useState<RepairCause>("breakdown");
  const [error, setError] = useState<string | null>(null);

  const vehicle = vehicles.find((v) => v.vehicleId === selected);

  const pickVehicle = (id: string) => {
    setSelected(id);
    const v = vehicles.find((x) => x.vehicleId === id);
    // Пробег подсказываем текущим, но человек вправе вписать свой: его проверяет база.
    if (v) setOdometer(String(v.currentOdometer));
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const km = Number(odometer);
    if (!vehicle || !description.trim() || odometer === "" || !Number.isFinite(km) || km < 0) {
      setError(vehicle ? tError("errFieldMissing") : t("repairPickVehicle"));
      return;
    }
    if (km < vehicle.currentOdometer) {
      setError(tError("repair_odometer_below_current"));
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
        });
        onDone(id);
      } catch (err) {
        setError(tError(errorCode(err)));
      }
    });
  };

  return (
    <form onSubmit={submit} className="space-y-3 rounded-2xl bg-card p-4 shadow-sm">
      <h2 className="text-base font-semibold">{t("repairNewTitle")}</h2>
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
            onChange={(e) => setOdometer(e.target.value)}
            className={fieldCls}
            required
          />
        </label>
        <label className={labelCls}>
          {t("repairCause")}
          <select value={cause} onChange={(e) => setCause(e.target.value as RepairCause)} className={fieldCls}>
            <option value="breakdown">{t("repairCauseBreakdown")}</option>
            <option value="accident">{t("repairCauseAccident")}</option>
          </select>
        </label>
      </div>
      {vehicle && (
        <p className="text-xs text-muted-foreground">
          {tf("repairOdometerCurrent", { n: formatNumber(vehicle.currentOdometer, locale) })}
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
