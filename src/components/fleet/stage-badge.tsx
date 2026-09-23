"use client";

import type { VehicleStatus, HealthStatus } from "@/types/database";
import {
  resolveVehicleStage,
  STAGE_COLOR,
  STAGE_LABEL_KEY,
} from "@/lib/fleet/stage";
import { useI18n } from "@/lib/i18n/context";

// Единый чип стадии — заменяет показ статуса + health одновременно.
export function StageBadge({
  status,
  health,
  hasDriver,
  hasServiceBase = true,
}: {
  status: VehicleStatus;
  health: HealthStatus;
  hasDriver: boolean;
  /** Внесено ли первое ТО: без него сервисного статуса не показываем (см. stage.ts). */
  hasServiceBase?: boolean;
}) {
  const { t } = useI18n();
  const stage = resolveVehicleStage(status, health, hasDriver, hasServiceBase);
  return (
    <span className="inline-flex items-center gap-2 text-xs font-medium">
      <span className={`size-2.5 rounded-full ${STAGE_COLOR[stage]}`} />
      {t(STAGE_LABEL_KEY[stage])}
    </span>
  );
}
