// Правила ручного показания одометра — без I/O, чтобы их держал тест.
//
// Два отказа, и оба — с объяснением, а не с общим «Ошибка»:
//
// 1. Потолок и мусор. Опечатка «123456789» поднимает `current_odometer` НАВСЕГДА
//    (триггер 157 берёт максимум живых точек), и снять её можно лишь аннулированием.
// 2. Показание ниже текущего. Форма машины и экран «Внести пробег» записывают точку
//    «сейчас»; число меньше уже известного пробега не может быть правдой сегодня —
//    это либо опечатка сейчас, либо опечатка раньше. Первую человек поправит в поле,
//    вторую чинят аннулированием ошибочной точки на карточке обхода (точку акта —
//    исправлением на самом акте, 221), а не новой точкой: новая «исправляющая» точка ниже максимума счётчик не опускает (триггер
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

/**
 * Сколько километров сверх текущего пробега акт принимает без вопроса (владелец 05.10).
 * За смену или неделю фургон столько не проезжает, а лишняя цифра («1 111 395» вместо
 * «111 395») даёт скачок на порядки — её и ловим до подписей.
 */
export const ACT_ODOMETER_JUMP_WARN_KM = 5_000;

export type ActOdometerWarning = "below" | "jump";

/**
 * Предупреждение у поля пробега в акте передачи — не запрет: машина могла стоять в
 * ремонте с подменным прибором, импорт мог принести старое число. Человек подтверждает
 * галочкой «сверено с прибором» ДО подписей, а не после: подписывают уже проверенное.
 *
 * Молчим, когда сравнивать не с чем: у машины без пробега (новая, импорт без числа)
 * любое показание было бы «скачком», и галочку привыкли бы ставить не глядя.
 */
export function actOdometerWarning(km: number, current: number | null | undefined): ActOdometerWarning | null {
  if (!Number.isFinite(km) || km <= 0) return null;
  if (current == null || !(current > 0)) return null;
  const rounded = Math.round(km);
  if (rounded < current) return "below";
  if (rounded - current > ACT_ODOMETER_JUMP_WARN_KM) return "jump";
  return null;
}

export type ActCorrectionRefusal = OdometerRefusal | "odoActSameValue";

/**
 * Верное число при исправлении пробега акта. Ниже текущего — можно и нужно: ради этого
 * исправление и существует. Не принимаем мусор, потолок и то же самое число, что в акте
 * (исправлять нечего, а аннулирование всё равно встало бы в журнал).
 */
export function actCorrectionRefusal(correctKm: number, actKm: number): ActCorrectionRefusal | null {
  const base = odometerRefusal(correctKm, null);
  if (base) return base;
  if (Math.round(correctKm) === Math.round(actKm)) return "odoActSameValue";
  return null;
}
