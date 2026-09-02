// Фильтр склада по машине: показывает только позиции, совместимые с её моделью.
"use client";

import { useRouter } from "next/navigation";
import { useI18n } from "@/lib/i18n/context";
import type { VehicleOption } from "@/lib/workshop/query";

export function VehicleFilter({
  vehicles,
  value,
  category,
}: {
  vehicles: VehicleOption[];
  value: string;
  category: string | null;
}) {
  const { t } = useI18n();
  const router = useRouter();
  return (
    <select
      value={value}
      onChange={(e) => {
        const params = new URLSearchParams({ tab: "stock" });
        if (category) params.set("cat", category);
        if (e.target.value) params.set("vehicle", e.target.value);
        router.push(`/workshop?${params.toString()}`, { scroll: false });
      }}
      aria-label={t("wsMoveVehicle")}
      className="min-h-11 w-full rounded-xl border border-border bg-card px-3 text-sm"
    >
      <option value="">{t("wsAllVehicles")}</option>
      {vehicles.map((v) => (
        <option key={v.id} value={v.id}>
          {v.plate_number} · {v.make} {v.model}
        </option>
      ))}
    </select>
  );
}
