"use client";

import type { HealthStatus } from "@/types/database";
import { HEALTH_COLORS } from "@/lib/fleet/health";
import { useI18n } from "@/lib/i18n/context";

export function HealthBadge({ status }: { status: HealthStatus }) {
  const { t } = useI18n();
  return (
    <span className="inline-flex items-center gap-2 text-xs font-medium">
      <span className={`size-2.5 rounded-full ${HEALTH_COLORS[status]}`} />
      {t(status)}
    </span>
  );
}
