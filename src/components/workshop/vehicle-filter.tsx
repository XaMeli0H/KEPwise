// Фильтр склада по машине: показывает только позиции, совместимые с её моделью.
"use client";

import { useRouter } from "next/navigation";
import { useI18n } from "@/lib/i18n/context";
import type { VehicleOption } from "@/lib/workshop/query";

export function VehicleFilter({
  vehicles,
  value,
  category,
  basePath = "/workshop/stock",
}: {
  vehicles: VehicleOption[];
  value: string;
  category: string | null;
  basePath?: string;
}) {
  const { t } = useI18n();
  const router = useRouter();
  return (
    <select
      value={value}
      onChange={(e) => {
        const params = new URLSearchParams();
        if (category) params.set("cat", category);
        if (e.target.value) params.set("vehicle", e.target.value);
        const qs = params.toString();
        router.push(qs ? `${basePath}?${qs}` : basePath, { scroll: false });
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
