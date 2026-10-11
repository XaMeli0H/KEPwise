// Точка журнала пробега от месячной строки топлива — чистая логика, без I/O.
//
// Месячные строки (`fuel_entries`) больше не пишутся (спек 2026-10-11, решение 17), но их
// точки остались в журнале `vehicle_odometer_entries`. Здесь — то, чем эти точки находят:
// обнуление топлива (reset-points.ts) аннулирует их, лента машины прячет служебную метку.
import { localToUtcIso } from "@/lib/fuel-audit/normalize";
import { daysInMonth } from "@/lib/fuel-audit/period";

/** «ГГГГ-ММ» или любая ISO-дата → «ГГГГ-ММ-01». */
function firstOfMonth(period: string): string {
  return `${period.slice(0, 7)}-01`;
}

/**
 * Прежний момент точки строки — как его ставил код до 27.09: всегда конец месяца.
 * Нужен, чтобы найти и аннулировать точки, записанные до метки `fuelEntryPointTag`.
 */
export function legacyMonthEndMoment(periodMonth: string, tz: string): string {
  const [y, m] = firstOfMonth(periodMonth).split("-").map(Number);
  const last = `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(daysInMonth(y, m)).padStart(2, "0")}`;
  return localToUtcIso(`${last}T23:59`, tz);
}

/**
 * Метка точки журнала, которую породила месячная строка. По ней правка и удаление
 * строки находят СВОЮ точку и аннулируют её: до 27.09 правка добавляла вторую точку
 * с тем же моментом, и какая из двух станет «пробегом на конец месяца», решал
 * случайный uuid; удаление строки оставляло её точку считать километры дальше.
 */
export const FUEL_ENTRY_TAG_PREFIX = "fuel-entry:";
export function fuelEntryPointTag(entryId: string): string {
  return `${FUEL_ENTRY_TAG_PREFIX}${entryId}`;
}
/** Служебная метка — не текст человека: в ленте машины её не показываем. */
export function isFuelEntryTag(comment: string | null | undefined): boolean {
  return typeof comment === "string" && comment.startsWith(FUEL_ENTRY_TAG_PREFIX);
}
