"use client";

import type { HealthStatus } from "@/types/database";
import { HEALTH_COLORS } from "@/lib/fleet/health";
import { useI18n } from "@/lib/i18n/context";

// Если машина «Простой»/«На ремонте» — показываем именно операционный статус
// (а не «ОК» по документам/сервису), чтобы не было противоречия.
const STATUS_OVERRIDE: Record<string, { color: string; key: string }> = {
  in_maintenance: { color: "bg-amber-500", key: "inMaintenance" },
  out_of_service: { color: "bg-slate-400", key: "outOfService" },
};

export function HealthBadge({
  status,
  vehicleStatus,
}: {
  status: HealthStatus;
  vehicleStatus?: string;
}) {
  const { t } = useI18n();
  const override = vehicleStatus ? STATUS_OVERRIDE[vehicleStatus] : undefined;
  const color = override ? override.color : HEALTH_COLORS[status];
  const label = override ? t(override.key) : t(status);

  return (
    <span className="inline-flex items-center gap-2 text-xs font-medium">
      <span className={`size-2.5 rounded-full ${color}`} />
      {label}
    </span>
  );
}
