// src/lib/workshop/work-date.ts — границы даты работы (записанная работа, завершение ремонта).
//
// Верхняя граница — «сегодня» фирмы. Сервер присылает его при рендере, и форма,
// открытая вечером и отправленная после полуночи, до 18.10 отказывала в
// сегодняшней дате («позже сегодняшней»), пока страницу не перезагрузят: её
// «сегодня» осталось вчерашним. Поэтому «сегодня» пересчитывается в момент
// отправки — по поясу фирмы, и никогда не раньше присланного сервером.
//
// Нижняя граница — год выпуска машины: работа не может быть сделана раньше, чем
// машина появилась. Год модели бывает на год впереди года сборки, поэтому
// граница — 1 января года ДО года выпуска. Она ловит опечатку в годе
// («2006» вместо «2026»); свежие ошибки на месяц-другой ловит предупреждение
// «старше года» под полем. Год неизвестен или неправдоподобен — границы нет:
// угадывать её значило бы отказать в настоящей записи.
import { todayIn } from "@/lib/i18n/datetime";

/** «Сегодня» фирмы сейчас — не раньше дня, присланного сервером при рендере. */
export function liveOrgToday(serverToday: string, timeZone?: string | null, now: Date = new Date()): string {
  const current = todayIn(timeZone, now);
  return current > serverToday ? current : serverToday;
}

/** Самая ранняя допустимая дата работы по году выпуска машины; `null` — границы нет. */
export function workDateFloor(vehicleYear: number | null | undefined): string | null {
  if (typeof vehicleYear !== "number" || !Number.isInteger(vehicleYear)) return null;
  if (vehicleYear < 1950 || vehicleYear > 2200) return null;
  return `${vehicleYear - 1}-01-01`;
}

/** Дата работы раньше границы машины. */
export function beforeVehicleFloor(dateIso: string, vehicleYear: number | null | undefined): boolean {
  const floor = workDateFloor(vehicleYear);
  return floor != null && dateIso < floor;
}
