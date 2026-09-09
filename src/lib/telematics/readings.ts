// src/lib/telematics/readings.ts — показания трекера: топливо и свежесть.
//
// Зачем отдельный модуль: одни и те же правила нужны и мастеру передачи авто
// (подставить значения в форму), и аудиту топлива (сверить расход). Разойтись
// они не должны, поэтому живут в одном месте и без I/O.
//
// Баки у машин разные, поэтому проценты в литры переводятся только при
// известном объёме. Средний бак выдумывать нельзя: ошибка в двадцать литров
// на каждой передаче превращает аудит в фантазию.

/** Что удалось прочитать с трекера. Любое поле может отсутствовать. */
export interface TelematicsReading {
  odometerKm?: number;
  /**
   * Сырой пробег и его единица измерения. В Traccar это два разных числа:
   * `totalDistance` — накопленное самой системой в метрах, `odometer` —
   * пришедшее от устройства в ЕГО единицах (часто километры) и, если машина
   * отдаёт шину, это настоящий одометр. Единицу гадать нельзя: ошибка в тысячу
   * раз проходит молча.
   */
  odometerRaw?: number;
  odometerUnit?: "m" | "km";
  /** Скорость на момент замера, км/ч. */
  speedKmh?: number;
  /** Ехала ли машина. Заполняется, если провайдер говорит это прямо. */
  moving?: boolean;
  /** Уровень бака в процентах, как отдаёт CAN-шина. */
  fuelPercent?: number;
  /** Литры — приходят не со всех машин, зато сразу сравнимы с чеком. */
  fuelLiters?: number;
  /**
   * Накопительный счётчик израсходованного топлива за жизнь машины, литры.
   * Считается блоком управления по времени открытия форсунок, а не по уровню
   * в баке, — поэтому ни плескание, ни форма бака на него не влияют. Для
   * аудита расхода это единственное точное число.
   */
  totalFuelUsedLiters?: number;
  /** Время показания в ISO. Без него показание считается несвежим. */
  at?: string | null;
}

/** Старше этого срока показание не подставляем молча. */
export const FRESH_HOURS = 2;

/**
 * Литры в баке. Измеренные важнее пересчёта из процентов: пересчёт — оценка,
 * а измерение сравнимо с заправочным чеком.
 */
export function fuelLiters(r: TelematicsReading, tankLiters: number | null): number | null {
  if (r.fuelLiters != null) return round2(r.fuelLiters);
  if (r.fuelPercent == null || !tankLiters || tankLiters <= 0) return null;
  return round2((r.fuelPercent / 100) * tankLiters);
}

/** Уровень в процентах. Больше сотни не бывает — датчик врёт или бак меняли. */
export function fuelPercent(r: TelematicsReading, tankLiters: number | null): number | null {
  if (r.fuelPercent != null) return clampPercent(r.fuelPercent);
  if (r.fuelLiters == null || !tankLiters || tankLiters <= 0) return null;
  return clampPercent((r.fuelLiters / tankLiters) * 100);
}

/** Возраст показания в часах; null — времени нет или оно нечитаемо. */
export function readingAge(at: string | null | undefined, now = Date.now()): number | null {
  if (!at) return null;
  const ms = Date.parse(at);
  if (Number.isNaN(ms)) return null;
  return round2((now - ms) / 3600_000);
}

/**
 * Можно ли подставлять показание в форму. Время из будущего не свежее, а
 * подозрительное: часы на трекере сбились, доверять такому нельзя.
 */
export function isFresh(at: string | null | undefined, now = Date.now()): boolean {
  const age = readingAge(at, now);
  if (age == null || age < 0) return false;
  return age <= FRESH_HOURS;
}

const round2 = (n: number) => Math.round(n * 100) / 100;
const clampPercent = (n: number) => round2(Math.min(100, Math.max(0, n)));

/** Ниже этой скорости считаем машину стоящей: дрожание GPS даёт единицы км/ч. */
const STOPPED_KMH = 3;

/**
 * Можно ли верить уровню топлива. На ходу — нельзя: в фургонах стоят
 * поплавковые датчики, они и в покое врут на 10–20 %, а плескание топлива при
 * движении меняет показание до четверти бака. Для акта передачи такая цифра
 * негодна.
 *
 * Неизвестно, ехала ли машина, — тоже ненадёжно: молча подставить значение, за
 * которое нельзя поручиться, хуже пустого поля.
 */
export function fuelIsReliable(r: TelematicsReading): boolean {
  if (r.fuelPercent == null && r.fuelLiters == null) return false;
  if (r.moving === true) return false;
  if (r.moving === false) return true;
  if (r.speedKmh == null) return false;
  return r.speedKmh <= STOPPED_KMH;
}

/**
 * Пробег в километрах из сырого значения. Без указанной единицы не считаем
 * вовсе: «187430» — это и 187 км в метрах, и 187 430 км в километрах, и
 * ошибиться тут значит испортить и расход, и межсервисный интервал.
 */
export function odometerKm(r: TelematicsReading): number | null {
  if (r.odometerRaw == null || !Number.isFinite(r.odometerRaw)) return null;
  if (r.odometerUnit === "km") return Math.round(r.odometerRaw);
  if (r.odometerUnit === "m") return Math.round(r.odometerRaw / 1000);
  return null;
}

/**
 * Сколько сожжено между двумя показаниями счётчика. Счётчик только растёт;
 * если новое меньше старого — его обнулили (замена блока управления или
 * прошивки), и честный ответ «не знаем», а не отрицательный расход, который
 * испортил бы весь период.
 */
export function fuelBurned(
  from: number | null | undefined,
  to: number | null | undefined,
): number | null {
  if (from == null || to == null) return null;
  if (!Number.isFinite(from) || !Number.isFinite(to)) return null;
  if (to < from) return null;
  return round2(to - from);
}
