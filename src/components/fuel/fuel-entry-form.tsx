// src/components/fuel/fuel-entry-form.tsx
"use client";

import { useState } from "react";
import { useGuardedSubmit } from "@/lib/hooks/use-guarded-submit";
import { useRouter } from "next/navigation";
import { useI18n } from "@/lib/i18n/context";
import { addFuelEntry } from "@/lib/actions/fuel";
import { fuelUnitKeys } from "@/lib/fuel/units";
import { Spinner } from "@/components/ui/spinner";
import type { VehicleFuelType } from "@/types/database";

function currentMonth(): string {
  // YYYY-MM for <input type="month"> default. Computed on the client.
  const now = new Date();
  const m = `${now.getMonth() + 1}`.padStart(2, "0");
  return `${now.getFullYear()}-${m}`;
}

export function FuelEntryForm({
  vehicleId,
  previousOdometer,
  fuelType,
}: {
  vehicleId: string;
  /** Последнее живое показание ПО ЖУРНАЛУ; null — журнал по этой машине пуст. */
  previousOdometer: number | null;
  fuelType: VehicleFuelType;
}) {
  const { t, locale } = useI18n();
  const units = fuelUnitKeys(fuelType);
  const router = useRouter();
  const [pending, start] = useGuardedSubmit();
  const [month, setMonth] = useState(currentMonth);
  const [odometer, setOdometer] = useState("");
  const [liters, setLiters] = useState("");
  const [comment, setComment] = useState("");
  const [error, setError] = useState(false);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const odo = Number(odometer);
    const l = Number(liters);
    if (!month || !Number.isFinite(odo) || !Number.isFinite(l)) return;
    setError(false);
    start(async () => {
      try {
        await addFuelEntry({ vehicleId, periodMonth: month, odometer: odo, liters: l, comment });
        setOdometer("");
        setLiters("");
        setComment("");
        router.refresh();
      } catch {
        setError(true);
      }
    });
  };

  const field = "min-h-11 w-full rounded-xl border border-border bg-card px-3 text-sm";

  return (
    <form onSubmit={submit} className="space-y-3 rounded-2xl bg-card p-4 shadow-sm">
      <p className="text-sm font-medium">{t("fuelAddMonth")}</p>
      <div className="grid grid-cols-2 gap-3">
        <label className="space-y-1 text-xs text-muted-foreground">
          {t("fuelMonth")}
          <input type="month" value={month} onChange={(e) => setMonth(e.target.value)} className={field} required />
        </label>
        <label className="space-y-1 text-xs text-muted-foreground">
          {t("fuelOdometer")}
          <input
            type="number"
            inputMode="numeric"
            value={odometer}
            onChange={(e) => setOdometer(e.target.value)}
            // Подсказки нет, когда в журнале по машине ничего нет: пустая подсказка
            // честнее подставленного числа из другого места (раньше сюда попадал
            // vehicles.current_odometer под подписью «прошлый пробег»).
            placeholder={
              previousOdometer != null
                ? `${t("fuelPrevOdometer")}: ${previousOdometer.toLocaleString(locale)}`
                : undefined
            }
            className={field}
            required
          />
        </label>
        <label className="space-y-1 text-xs text-muted-foreground">
          {t(units.quantity)}
          <input
            type="number"
            inputMode="decimal"
            step="0.01"
            value={liters}
            onChange={(e) => setLiters(e.target.value)}
            className={field}
            required
          />
        </label>
        <label className="space-y-1 text-xs text-muted-foreground">
          {t("fuelComment")}
          <input type="text" value={comment} onChange={(e) => setComment(e.target.value)} className={field} />
        </label>
      </div>
      {error && <p className="text-xs text-danger">{t("fuelNoData")}</p>}
      <button
        type="submit"
        disabled={pending}
        aria-busy={pending || undefined}
        className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-full bg-accent px-3 text-sm font-medium text-accent-foreground transition-transform duration-100 active:scale-[0.98] disabled:opacity-50"
      >
        {pending && <Spinner />}
        {t("save")}
      </button>
    </form>
  );
}
