"use client";

import { useRouter } from "next/navigation";
import { useI18n } from "@/lib/i18n/context";
import type { DriverOption } from "@/lib/complaints/query";

// Выбор водителя для вкладки статистики. Пусто = «Все водители» (общая стата).
export function DriverStatFilter({
  drivers,
  value,
  period,
}: {
  drivers: DriverOption[];
  value: string;
  period: string;
}) {
  const router = useRouter();
  const { t } = useI18n();

  return (
    <select
      value={value}
      onChange={(e) => {
        const d = e.target.value;
        const params = new URLSearchParams();
        params.set("tab", "stats");
        if (period) params.set("period", period);
        if (d) params.set("driver", d);
        router.replace(`/complaints?${params.toString()}`, { scroll: false });
      }}
      className="min-h-11 w-full rounded-xl border border-border bg-card px-3 text-sm"
    >
      <option value="">{t("allDrivers")}</option>
      {drivers.map((d) => (
        <option key={d.id} value={d.id}>
          {d.full_name}
        </option>
      ))}
    </select>
  );
}
