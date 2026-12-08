"use client";

// Поле пробега в акте, где машину СДАЁТ водитель (05.11, прод: KW BL 76 и KW BL 89 —
// мастер подставлял прежнее число, его подтверждали не глядя, и пробег водителей за
// октябрь пропал из аудита топлива). Поле здесь не подставляется из карточки: под ним
// подсказка «последний пробег», а то же число спустя сутки требует причину — до подписей,
// чтобы водитель подписывал акт, где причина уже написана.
import { useState } from "react";
import { useI18n } from "@/lib/i18n/context";
import { interpolate } from "@/lib/i18n/interpolate";
import { formatDate, formatNumber } from "@/lib/i18n/datetime";
import {
  ACT_ODOMETER_MIN_GROWTH_KM,
  ACT_UNCHANGED_REASON_MAX,
  actOdometerUnchanged,
  trackerConfirmsUnchanged,
  unchangedReasonOk,
  type LastOdometerPoint,
} from "@/lib/fleet/odometer-rules";
import type { OdometerPrefill } from "@/lib/telematics/odometer-prefill";

/**
 * Нужна ли причина для этого числа — то же правило, что у сервера. `forced` — сервер уже
 * отказал `odometer_unchanged` (часы телефона и сервера разошлись у границы суток):
 * тогда поле причины открыто, даже если по часам телефона сутки ещё не прошли.
 */
export function actOdometerNeedsReason(
  km: string,
  last: LastOdometerPoint | null | undefined,
  prefill: OdometerPrefill | null | undefined,
  forced = false,
  nowMs: number = Date.now(),
): boolean {
  const n = Number(km);
  if (trackerConfirmsUnchanged(n, prefill, nowMs)) return false;
  // Сервер отказал, а сверить не с чем (данные мастера ещё не пришли) — просим причину.
  if (forced) {
    if (last == null) return true;
    const grown = Math.round(n) - Math.round(last.odometer);
    return grown >= 0 && grown < ACT_ODOMETER_MIN_GROWTH_KM;
  }
  return actOdometerUnchanged(n, last, nowMs);
}

/** На сколько километров число акта выше последнего показания (для текста «всего на N км»). */
function grownKm(km: string, last: LastOdometerPoint): number {
  return Math.round(Number(km)) - Math.round(last.odometer);
}

/** Акт можно проводить: причина либо не нужна, либо написана. */
export function actOdometerReasonMissing(
  km: string,
  last: LastOdometerPoint | null | undefined,
  prefill: OdometerPrefill | null | undefined,
  reason: string,
  forced = false,
): boolean {
  return actOdometerNeedsReason(km, last, prefill, forced) && !unchangedReasonOk(reason);
}

export function ActOdometerUnchanged({
  km,
  last,
  currentOdometer,
  prefill,
  reason,
  onReason,
  forced = false,
  timezone,
}: {
  km: string;
  last: LastOdometerPoint | null | undefined;
  /** Пробег из карточки — запасная подсказка, когда в журнале точек нет (импорт). */
  currentOdometer: number | null | undefined;
  prefill: OdometerPrefill | null | undefined;
  reason: string;
  onReason: (reason: string) => void;
  forced?: boolean;
  timezone?: string | null;
}) {
  const { t, locale } = useI18n();
  // Момент открытия мастера: «N дн. назад» и сверка суток не пляшут от перерисовки к перерисовке.
  const [now] = useState(() => Date.now());
  const hint = last
    ? interpolate(t("odoActLastKnown"), {
        km: formatNumber(last.odometer, locale),
        date: formatDate(last.recordedAt, timezone, locale),
      })
    : currentOdometer && currentOdometer > 0
      ? interpolate(t("odoActCardKnown"), { km: formatNumber(currentOdometer, locale) })
      : null;
  const needs = actOdometerNeedsReason(km, last, prefill, forced, now);

  return (
    <>
      {hint && <p className="-mt-2 mb-3 text-xs text-muted-foreground">{hint}</p>}
      {needs && (
        <div role="alert" className="mb-3 rounded-xl border border-warning/50 bg-warning/10 p-2.5 text-xs">
          <p className="leading-snug">
            {last
              ? interpolate(t(grownKm(km, last) > 0 ? "odoActBarelyChangedWarn" : "odoActUnchangedWarn"), {
                  km: formatNumber(grownKm(km, last), locale),
                  date: formatDate(last.recordedAt, timezone, locale),
                  days: String(Math.max(1, Math.floor((now - Date.parse(last.recordedAt)) / 86_400_000))),
                })
              : t("odoActUnchangedRefused")}
          </p>
          <textarea
            value={reason}
            onChange={(e) => onReason(e.target.value)}
            rows={3}
            maxLength={ACT_UNCHANGED_REASON_MAX}
            aria-label={t("odoActUnchangedReasonPh")}
            placeholder={t("odoActUnchangedReasonPh")}
            className="mt-2 w-full rounded-lg border border-border bg-card px-3 py-2.5 text-sm"
          />
        </div>
      )}
    </>
  );
}
