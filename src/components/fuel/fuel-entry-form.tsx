// src/components/fuel/fuel-entry-form.tsx
"use client";

import { useState } from "react";
import { useGuardedSubmit } from "@/lib/hooks/use-guarded-submit";
import { useRouter } from "next/navigation";
import { useI18n } from "@/lib/i18n/context";
import { addFuelEntry } from "@/lib/actions/fuel";
import { errorCode } from "@/lib/i18n/action-errors";
import { localToday } from "@/lib/i18n/local-date";
import { MAX_ODOMETER } from "@/lib/fleet/odometer-point";
import { fuelUnitKeys } from "@/lib/fuel/units";
import { Spinner } from "@/components/ui/spinner";
import type { VehicleFuelType } from "@/types/database";

function currentMonth(): string {
  // YYYY-MM for <input type="month"> default. Computed on the client.
  return localToday().slice(0, 7);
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
  const { t, tError, locale } = useI18n();
  const units = fuelUnitKeys(fuelType);
  const router = useRouter();
  const [pending, start] = useGuardedSubmit();
  const [month, setMonth] = useState(currentMonth);
  const [odometer, setOdometer] = useState("");
  const [liters, setLiters] = useState("");
  const [comment, setComment] = useState("");
  const [error, setError] = useState<string | null>(null);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const odo = Number(odometer);
    const l = Number(liters);
    if (!month || !Number.isFinite(odo) || !Number.isFinite(l)) return;
    setError(null);
    start(async () => {
      try {
        await addFuelEntry({ vehicleId, periodMonth: month, odometer: odo, liters: l, comment });
        setOdometer("");
        setLiters("");
        setComment("");
        router.refresh();
      } catch (err) {
        // Причина словами: «месяц уже заведён — правь его в списке ниже», «пробег
        // больше 2 000 000 км», «нет прав». До 27.09 любой отказ был «Нет данных».
        setError(tError(errorCode(err)));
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
          {/* Будущий месяц — всегда опечатка; сервер откажет и сам, а здесь его не выбрать. */}
          <input type="month" value={month} max={currentMonth()} onChange={(e) => setMonth(e.target.value)} className={field} required />
        </label>
        <label className="space-y-1 text-xs text-muted-foreground">
          {t("fuelOdometer")}
          <input
            type="number"
            inputMode="numeric"
            min={0}
            max={MAX_ODOMETER}
            step={1}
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
            min={0}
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
      {error && <p role="alert" className="text-xs text-danger">{error}</p>}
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
