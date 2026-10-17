// Подпись кнопки «Подставить N км · с трекера, …»: свежее показание — время, устаревшее —
// дата и время (иначе вчерашнее число выглядело бы сегодняшним). Один код для обхода месяца
// и доски ТО; без React и server-only.
import { interpolate } from "@/lib/i18n/interpolate";
import { formatNumber, formatShortDateTime, formatTime } from "@/lib/i18n/datetime";
import type { OdometerPrefill } from "./odometer-prefill";
import { isFresh } from "./readings";

export function trackerButtonLabel(
  t: (key: string) => string,
  prefill: Pick<OdometerPrefill, "km" | "at">,
  timezone: string | null | undefined,
  locale: string,
  now: number = Date.now(),
): string {
  return interpolate(t("odoTrackerUse"), {
    km: formatNumber(prefill.km, locale),
    time: isFresh(prefill.at, now) ? formatTime(prefill.at, timezone, locale) : formatShortDateTime(prefill.at, timezone, locale),
  });
}
