// Фильтры списка ремонтов: этап, машина, локация машины (если их больше одной),
// «на гарантии». Живут в адресе и ЗАМЕНЯЮТ его, а не кладут в историю
// (решение 01.10, filter-history): «назад» ведёт на прежний экран, а не на прежний фильтр.
"use client";

import { useTransition } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useI18n } from "@/lib/i18n/context";

const STAGES = ["new", "in_progress", "done", "cancelled"] as const;
const STAGE_KEY: Record<(typeof STAGES)[number], string> = {
  new: "repairStageNew",
  in_progress: "repairStageInProgress",
  done: "repairStageDone",
  cancelled: "repairStageCancelled",
};

export function RepairsFilters({
  vehicles,
  locations,
  stage,
  vehicle,
  org,
  warranty,
}: {
  /** Значения, как их разобрала страница: битый или устаревший адрес даёт пустую строку («все»). */
  stage: string;
  vehicle: string;
  org: string;
  warranty: boolean;
  vehicles: { id: string; label: string }[];
  /** Пусто, если у фирмы одна локация: фильтра по ней тогда нет. */
  locations: { id: string; label: string }[];
}) {
  const { t } = useI18n();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [pending, start] = useTransition();

  const go = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(patch)) {
      if (v === null || v === "") next.delete(k);
      else next.set(k, v);
    }
    // Открытая форма — разовое состояние; год относится к выбранной машине.
    next.delete("new");
    next.delete("recorded");
    if ("vehicle" in patch) next.delete("year");
    const qs = next.toString();
    start(() => router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false }));
  };

  const select =
    "h-8 shrink-0 rounded-full border border-border bg-card px-3 text-xs font-medium text-muted-foreground";
  const chip = `inline-flex h-8 shrink-0 items-center whitespace-nowrap rounded-full border px-3 text-xs font-medium ${
    warranty ? "border-accent bg-accent text-accent-foreground" : "border-border bg-card text-muted-foreground"
  }`;

  return (
    <div
      className={`-mx-1 flex items-center gap-1.5 overflow-x-auto px-1 pb-1 transition-opacity ${pending ? "opacity-60" : ""}`}
      aria-busy={pending || undefined}
    >
      <select
        aria-label={t("repairStatus")}
        value={stage}
        onChange={(e) => go({ stage: e.target.value || null })}
        className={select}
      >
        <option value="">{t("repairFilterAllStages")}</option>
        {STAGES.map((s) => (
          <option key={s} value={s}>
            {t(STAGE_KEY[s])}
          </option>
        ))}
      </select>
      <select
        aria-label={t("repairVehicle")}
        value={vehicle}
        onChange={(e) => go({ vehicle: e.target.value || null })}
        className={select}
      >
        <option value="">{t("repairFilterAllVehicles")}</option>
        {vehicles.map((v) => (
          <option key={v.id} value={v.id}>
            {v.label}
          </option>
        ))}
      </select>
      {locations.length > 1 && (
        <select
          aria-label={t("repairFilterAllLocations")}
          value={org}
          onChange={(e) => go({ org: e.target.value || null })}
          className={select}
        >
          <option value="">{t("repairFilterAllLocations")}</option>
          {locations.map((l) => (
            <option key={l.id} value={l.id}>
              {l.label}
            </option>
          ))}
        </select>
      )}
      <button type="button" aria-pressed={warranty} onClick={() => go({ warranty: warranty ? null : "1" })} className={chip}>
        {t("repairFilterWarranty")}
      </button>
    </div>
  );
}
