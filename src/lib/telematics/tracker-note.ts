// Чистые правила подписи у поля пробега: без React и без server-only,
// чтобы формы (клиент) и тесты пользовались одним кодом.
import type { OdometerPrefill } from "./odometer-prefill";
import { isFresh } from "./readings";

export type TrackerNoteState =
  | { kind: "fresh" | "stale"; at: string }
  | { kind: "edited"; km: number }
  | { kind: "jump"; km: number; diff: number }
  | { kind: "none" };

const isToday = (eventDate: string | null, today: string) => eventDate === null || eventDate === today;

export function initialOdometerValue(
  prefill: OdometerPrefill | null | undefined,
  fallback: string,
  eventDate: string | null,
  today: string,
): string {
  if (prefill?.decision === "fill" && isToday(eventDate, today)) return String(prefill.km);
  return fallback;
}

export function trackerNoteState(
  prefill: OdometerPrefill | null | undefined,
  value: string,
  currentOdometer: number,
  eventDate: string | null,
  today: string,
  now: number = Date.now(),
): TrackerNoteState {
  if (!prefill) return { kind: "none" };
  if (!isToday(eventDate, today)) return { kind: "none" };
  if (prefill.decision === "jump") {
    return { kind: "jump", km: prefill.km, diff: prefill.km - currentOdometer };
  }
  if (prefill.decision === "skip") return { kind: "none" };
  if (value === String(prefill.km)) {
    return { kind: isFresh(prefill.at, now) ? "fresh" : "stale", at: prefill.at };
  }
  return { kind: "edited", km: prefill.km };
}

/** `pressed` — для форм, где число подставляет только кнопка: набранное руками такое же число — «вручную». */
export function filledFlag(prefill: OdometerPrefill | null | undefined, value: string, pressed = true): boolean {
  return pressed && prefill?.decision === "fill" && value === String(prefill.km);
}
