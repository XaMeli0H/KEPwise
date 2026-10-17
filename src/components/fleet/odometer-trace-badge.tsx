"use client";

// Источник сохранённого пробега: «с трекера» или «вручную (трекер: N км)».
// Нет следа (старая запись) — ничего не рисуем.
import { useI18n } from "@/lib/i18n/context";
import { interpolate } from "@/lib/i18n/interpolate";
import { formatNumber } from "@/lib/i18n/datetime";
import type { TraceSource } from "@/lib/telematics/odometer-prefill";

export function OdometerTraceBadge({ trace }: { trace: TraceSource | undefined }) {
  const { t, locale } = useI18n();
  if (!trace) return null;
  if (trace.source === "telematics") {
    return <span className="text-xs text-muted-foreground">{t("odoTraceTelematics")}</span>;
  }
  if (trace.telematicsKm == null) return null;
  return (
    <span className="text-xs text-muted-foreground">
      {interpolate(t("odoTraceManual"), { km: formatNumber(trace.telematicsKm, locale) })}
    </span>
  );
}
