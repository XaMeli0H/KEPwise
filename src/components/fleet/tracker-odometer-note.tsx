"use client";

// Строка под полем пробега: откуда число и стоит ли ему верить. Правила — в
// @/lib/telematics/tracker-note (чисто, под тестами); здесь только текст.
import { useI18n } from "@/lib/i18n/context";
import { interpolate } from "@/lib/i18n/interpolate";
import { formatNumber, formatShortDateTime, formatTime } from "@/lib/i18n/datetime";
import type { OdometerPrefill } from "@/lib/telematics/odometer-prefill";
import { trackerNoteState } from "@/lib/telematics/tracker-note";

export function TrackerOdometerNote({
  prefill,
  value,
  currentOdometer,
  eventDate,
  today,
  timezone,
}: {
  prefill: OdometerPrefill | null | undefined;
  value: string;
  currentOdometer: number;
  eventDate: string | null;
  today: string;
  /** Часовой пояс компании; без него время показывается по умолчанию (Берлин). */
  timezone?: string | null;
}) {
  const { t, locale } = useI18n();
  const state = trackerNoteState(prefill, value, currentOdometer, eventDate, today);
  if (state.kind === "none") return null;

  let text: string;
  let warn = false;
  switch (state.kind) {
    case "fresh":
      text = interpolate(t("odoTrackerFresh"), { time: formatTime(state.at, timezone, locale) });
      break;
    case "stale":
      text = interpolate(t("odoTrackerStale"), { when: formatShortDateTime(state.at, timezone, locale) });
      warn = true;
      break;
    case "edited":
      text = interpolate(t("odoTrackerEdited"), { km: formatNumber(state.km, locale) });
      break;
    case "jump":
      text = interpolate(t("odoTrackerJump"), {
        km: formatNumber(state.km, locale),
        diff: formatNumber(state.diff, locale),
      });
      warn = true;
      break;
  }

  return (
    <p className={`mt-1 text-xs leading-snug ${warn ? "text-warning" : "text-muted-foreground"}`}>{text}</p>
  );
}
