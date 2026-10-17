// Чистая логика поля «сделано на км» в плане ТО: кнопка трекера, сохранение, «текущий» пробег.
import type { OdometerPrefill } from "@/lib/telematics/odometer-prefill";
import { filledFlag } from "@/lib/telematics/tracker-note";

/** Кнопка «Подставить N км · с трекера»: есть годное показание и оно не равно сохранённому. */
export function showTrackerButton(prefill: OdometerPrefill | undefined, stored: string): boolean {
  return prefill?.decision === "fill" && String(prefill.km) !== stored;
}

/** Пробег, от которого считается срок: точка, сохранённая по трекеру, не должна считаться «впереди». */
export function effectiveCurrent(current: number, prefill: OdometerPrefill | undefined): number {
  return prefill?.decision === "fill" ? Math.max(current, prefill.km) : current;
}

/**
 * Что сохранять при уходе с поля. null — ничего: значение не менялось (нетронутая строка
 * не пишет ничего), пустое поле — это очистка точки (odometer: null), без подстановки.
 */
export function pointSave(
  value: string,
  storedValue: number | null,
  prefill: OdometerPrefill | undefined,
  used: boolean,
): { odometer: number | null; trackerToken?: string; trackerFilled: boolean } | null {
  const n = value === "" ? null : Number(value);
  if (n === storedValue) return null;
  return {
    odometer: n,
    trackerToken: prefill?.token,
    trackerFilled: n != null && used && filledFlag(prefill, value),
  };
}
