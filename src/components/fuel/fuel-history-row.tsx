// src/components/fuel/fuel-history-row.tsx
"use client";

import { AppIcon } from "@/components/ui/app-icon";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useI18n } from "@/lib/i18n/context";
import { formatNumber } from "@/lib/i18n/datetime";
import { updateFuelEntry, deleteFuelEntry } from "@/lib/actions/fuel";
import { fuelUnitKeys } from "@/lib/fuel/units";
import { MILEAGE_GAP_KEY } from "@/lib/fuel/calc";
import { Spinner } from "@/components/ui/spinner";
import type { FuelMonthRow } from "@/lib/fuel/query";
import type { VehicleFuelType } from "@/types/database";

// Deterministic thousands grouping (locale-independent) to avoid SSR/CSR
// hydration mismatch from Number.toLocaleString().
const grp = (n: number) => n.toString().replace(/\B(?=(\d{3})+(?!\d))/g, " ");

export function FuelHistoryRow({
  row,
  fuelType,
}: {
  row: FuelMonthRow;
  fuelType: VehicleFuelType;
}) {
  const { t, locale } = useI18n();
  const units = fuelUnitKeys(fuelType);
  const router = useRouter();
  const [pending, start] = useTransition();
  const [editing, setEditing] = useState(false);
  // В форму правки кладём число, которое в этой строке и лежит, а НЕ показание журнала:
  // иначе сохранение молча переписало бы введённое человеком значение числом из другого
  // хранилища — ровно то смешение, из-за которого экраны расходились.
  const [odometer, setOdometer] = useState(String(row.enteredOdometer ?? ""));
  const [liters, setLiters] = useState(String(row.liters));

  const dir = row.trend?.direction;
  const trendClass =
    dir === "up" ? "text-danger" : dir === "down" ? "text-success" : "text-muted-foreground";

  const save = () => {
    start(async () => {
      try {
        await updateFuelEntry({
          id: row.id,
          odometer: Number(odometer) || 0,
          liters: Number(liters) || 0,
        });
        setEditing(false);
        router.refresh();
      } catch {
        /* no-op */
      }
    });
  };

  const remove = () => {
    start(async () => {
      try {
        await deleteFuelEntry(row.id);
        router.refresh();
      } catch {
        /* no-op */
      }
    });
  };

  const field = "min-h-10 w-full rounded-lg border border-border bg-card px-2 text-sm";

  if (editing) {
    return (
      <div className="space-y-2 border-b border-border pb-3 last:border-0 last:pb-0">
        <p className="text-xs font-medium">{row.periodMonth.slice(0, 7)}</p>
        <div className="grid grid-cols-2 gap-2">
          <label className="space-y-1 text-xs text-muted-foreground">
            {t("fuelOdometer")}
            <input type="number" value={odometer} onChange={(e) => setOdometer(e.target.value)} className={field} />
          </label>
          <label className="space-y-1 text-xs text-muted-foreground">
            {t(units.quantity)}
            <input type="number" step="0.01" value={liters} onChange={(e) => setLiters(e.target.value)} className={field} />
          </label>
        </div>
        <div className="flex gap-2">
          <button type="button" onClick={save} disabled={pending} aria-busy={pending || undefined} className="inline-flex min-h-9 flex-1 items-center justify-center gap-2 rounded-lg bg-accent px-2 text-sm font-medium text-accent-foreground transition-transform duration-100 active:scale-[0.98] disabled:opacity-50">
            {pending && <Spinner className="size-3.5" />}
            {t("save")}
          </button>
          <button type="button" onClick={() => setEditing(false)} disabled={pending} className="min-h-9 rounded-lg border border-border px-3 text-sm">
            {t("cancel")}
          </button>
          <button type="button" onClick={remove} disabled={pending} className="min-h-9 rounded-lg border border-danger px-3 text-sm text-danger disabled:opacity-50">
            {t("delete")}
          </button>
        </div>
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={() => setEditing(true)}
      className="flex w-full items-center justify-between border-b border-border pb-2 text-left text-sm transition-transform duration-100 last:border-0 last:pb-0 active:scale-[0.99]"
    >
      <div>
        <p className="font-medium">{row.periodMonth.slice(0, 7)}</p>
        <p className="text-xs text-muted-foreground">
          {row.odometer != null ? grp(row.odometer) : "—"} · {row.liters.toFixed(0)} {t(units.unit)}
          {row.km != null ? ` · ${grp(row.km)} ${t("fuelKmMonth")}` : ""}
          {row.authorName ? <> · <AppIcon name="user" className="inline size-3 -translate-y-px" /> {row.authorName}</> : ""}
        </p>
      </div>
      <div className="text-right">
        {row.lPer100 != null ? (
          <>
            <p className="font-semibold">
              {formatNumber(row.lPer100, locale, 1)}{" "}
              <span className="text-xs font-normal text-muted-foreground">{t(units.per100)}</span>
            </p>
            {row.trend && (
              <p className={`text-xs ${trendClass}`}>
                {row.trend.deltaPct > 0 ? "+" : ""}
                {formatNumber(row.trend.deltaPct, locale, 1)}%
              </p>
            )}
            {row.anomaly && <p className="text-xs text-danger"><AppIcon name="warn" className="inline size-3.5 -translate-y-px" /> {t("fuelAnomaly")}</p>}
          </>
        ) : (
          // Почему расхода нет — словами: пробег месяца берут из журнала одометра.
          <p className="text-xs text-muted-foreground">
            {t(row.mileageGap ? MILEAGE_GAP_KEY[row.mileageGap] : "fuelBaseline")}
          </p>
        )}
      </div>
    </button>
  );
}
