// Правила ручного показания одометра — без I/O, чтобы их держал тест.
//
// Два отказа, и оба — с объяснением, а не с общим «Ошибка»:
//
// 1. Потолок и мусор. Опечатка «123456789» поднимает `current_odometer` НАВСЕГДА
//    (триггер 157 берёт максимум живых точек), и снять её можно лишь аннулированием.
// 2. Показание ниже текущего. Форма машины и экран «Внести пробег» записывают точку
//    «сейчас»; число меньше уже известного пробега не может быть правдой сегодня —
//    это либо опечатка сейчас, либо опечатка раньше. Первую человек поправит в поле,
//    вторую чинят аннулированием ошибочной точки на карточке обхода, а не новой
//    точкой: новая «исправляющая» точка ниже максимума счётчик не опускает (триггер
//    поднимает только вверх) и лишь добавляет в расход интервал с отрицательным пробегом.
import { MAX_ODOMETER } from "./odometer-point";

export type OdometerRefusal = "odoBadReading" | "odoBelowCurrent";

export function odometerRefusal(next: number, current: number | null): OdometerRefusal | null {
  if (typeof next !== "number" || !Number.isFinite(next) || next <= 0 || next > MAX_ODOMETER) {
    return "odoBadReading";
  }
  if (current != null && current > 0 && Math.round(next) < current) return "odoBelowCurrent";
  return null;
}
