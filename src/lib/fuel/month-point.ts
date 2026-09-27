// Точка журнала пробега от месячной строки топлива — чистая логика, без I/O.
//
// Месячная строка («сентябрь: 1 240 л, пробег 143 644») пишет показание в общий журнал
// `vehicle_odometer_entries`: расход, аудит и досье считают километры только по нему
// (решение 32). Здесь — три правила этой точки, каждое из которых уже стоило ошибки.
import { localToUtcIso } from "@/lib/fuel-audit/normalize";
import { daysInMonth } from "@/lib/fuel-audit/period";
import { MAX_ODOMETER } from "@/lib/fleet/odometer-point";

/** «ГГГГ-ММ» или любая ISO-дата → «ГГГГ-ММ-01». */
export function firstOfMonth(period: string): string {
  return `${period.slice(0, 7)}-01`;
}

/** Месяц в будущем относительно «сегодня» фирмы (`today` — «ГГГГ-ММ-ДД» в её поясе). */
export function isFutureMonth(period: string, today: string): boolean {
  return period.slice(0, 7) > today.slice(0, 7);
}

/**
 * Момент, к которому относится показание месячной строки.
 *
 * Прошедший месяц — его последний день, 23:59 в поясе фирмы: строку за август заводят
 * в сентябре, и точка «сейчас» приписала бы августовские километры сентябрю.
 *
 * ТЕКУЩИЙ месяц — момент ввода, а не конец месяца (ночной аудит 27.09). Точка на 30.09
 * 23:59, внесённая 10.09, оказывалась ПОЗЖЕ обходов и телематики 11–29.09: концом месяца
 * считалось число десятого числа, сентябрь занижался, октябрь завышался, а журнал
 * показывал «пробег упал» на 30.09. Показание, снятое 10.09, описывает 10.09.
 */
export function monthPointMoment(periodMonth: string, tz: string, now: Date = new Date()): string {
  const [y, m] = firstOfMonth(periodMonth).split("-").map(Number);
  const last = `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(daysInMonth(y, m)).padStart(2, "0")}`;
  const monthEnd = localToUtcIso(`${last}T23:59`, tz);
  return Date.parse(monthEnd) > now.getTime() ? now.toISOString() : monthEnd;
}

/**
 * Момент точки при ПРАВКЕ месячной строки (27.09, T1).
 *
 * Правка исправляет число, а не время показания: пробег, вписанный 10.09, описывает
 * 10.09, даже если опечатку поправили 20.09. Точка «сейчас» легла бы ПОСЛЕ обхода
 * 15.09 с бо́льшим пробегом — и журнал показал бы отрицательный отрезок 15.09→20.09.
 *
 * Поэтому: момент прежней точки этой строки (`originalPointAt`); прежней точки нет —
 * момент, который строка получила бы при создании (`entryRecordedAt`, колонка
 * `fuel_entries.recorded_at`). Прежняя точка в БУДУЩЕМ — наследие кода до 27.09
 * (конец текущего месяца): её момент не повторяем, берём момент создания строки.
 */
export function editPointMoment(p: {
  originalPointAt: string | null;
  entryRecordedAt: string;
  periodMonth: string;
  tz: string;
  now?: Date;
}): string {
  const now = p.now ?? new Date();
  if (p.originalPointAt && Date.parse(p.originalPointAt) <= now.getTime()) {
    return new Date(p.originalPointAt).toISOString();
  }
  const created = new Date(p.entryRecordedAt);
  const at = Number.isNaN(created.getTime()) || created.getTime() > now.getTime() ? now : created;
  return monthPointMoment(p.periodMonth, p.tz, at);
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

export type FuelNumbersProblem = "odoTooHigh" | "invalid_amount";

/**
 * Числа месячной строки. Потолок пробега тот же, что у обхода и импорта (`MAX_ODOMETER`):
 * опечатка «1 432 440» навсегда поднимает `current_odometer` (триггер 157 держит максимум
 * живых точек). Отрицательное схема и так не примет — но человек должен услышать
 * причину, а не общее «Ошибка».
 */
export function fuelNumbersProblem(odometer: number | null | undefined, liters: number): FuelNumbersProblem | null {
  if (!Number.isFinite(liters) || liters < 0 || liters > 999_999) return "invalid_amount";
  if (odometer == null) return null;
  if (!Number.isFinite(odometer) || odometer < 0) return "invalid_amount";
  if (odometer > MAX_ODOMETER) return "odoTooHigh";
  return null;
}
