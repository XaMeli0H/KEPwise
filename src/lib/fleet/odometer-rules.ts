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

/**
 * Сколько часов машина может простоять у водителя без единого километра, прежде чем
 * акт с тем же числом перестаёт быть правдоподобным (владелец 05.11). Выдача и возврат в
 * один день дают честный ноль; за сутки с машиной водитель уже ездит.
 */
export const ACT_ODOMETER_UNCHANGED_HOURS = 24;

/**
 * Меньше стольких километров за сутки с лишним у водителя — «почти не ездила» (решение
 * владельца №603, 08.12): прод, KW BL 83 — 93 569 09.11 и 93 570 в акте 12.11 при
 * заправке 60 л. «+1 км» обходил вопрос о неизменном пробеге, теперь не обходит.
 */
export const ACT_ODOMETER_MIN_GROWTH_KM = 20;

/** Точка журнала, с которой сверяем акт: наибольшее живое показание и когда его записали. */
export type LastOdometerPoint = { odometer: number; recordedAt: string };

/**
 * Акт, в котором машину СДАЁТ водитель, с тем же пробегом (или выросшим меньше чем на
 * `ACT_ODOMETER_MIN_GROWTH_KM`), что и больше суток назад
 * (прод, октябрь: KW BL 76 — 127 731 и 01.10, и в акте 29.10, хотя по карте водителя
 * 135 л). Мастер подставлял прежнее число, его подтверждали не глядя, и пробег водителя
 * пропадал: акт — единственная граница между водителями, а топливная карта — у водителя.
 *
 * Выдачу с базы правило не трогает: машина стояла на площадке, ноль там честный.
 * `last` — наибольшее живое показание (оно же пробег в карточке) с самой поздней датой
 * записи: важно, сколько времени число не менялось, а время знает только журнал.
 */
export function actOdometerUnchanged(
  km: number,
  last: LastOdometerPoint | null | undefined,
  nowMs: number,
): boolean {
  if (!last || !Number.isFinite(km) || km <= 0 || !(last.odometer > 0)) return false;
  // Ниже прежнего — другое предупреждение («below»); рост от 20 км — машина ездила.
  const grown = Math.round(km) - Math.round(last.odometer);
  if (grown < 0 || grown >= ACT_ODOMETER_MIN_GROWTH_KM) return false;
  const at = Date.parse(last.recordedAt);
  if (!Number.isFinite(at)) return false;
  return nowMs - at >= ACT_ODOMETER_UNCHANGED_HOURS * 3_600_000;
}

/** Причина «машина не ездила»: без неё акт с неизменным пробегом не проводится. */
export const ACT_UNCHANGED_REASON_MIN = 3;
export const ACT_UNCHANGED_REASON_MAX = 500;

export function unchangedReasonOk(reason: string | null | undefined): boolean {
  const r = (reason ?? "").trim();
  return r.length >= ACT_UNCHANGED_REASON_MIN && r.length <= ACT_UNCHANGED_REASON_MAX;
}

/**
 * Трекер сам говорит, что машина стоит (прогулка 05.11): синк пишет точку только при
 * росте пробега, и у честно стоящей машины с трекером последняя точка тоже старше суток.
 * Свежее (не старше тех же суток) показание прибора с тем же числом — доказательство
 * простоя, причину у человека не спрашиваем. Подпись снимка проверяет сервер.
 */
export function trackerConfirmsUnchanged(
  km: number,
  tracker: { km: number; at: string } | null | undefined,
  nowMs: number,
): boolean {
  if (!tracker || !(tracker.km > 0) || Math.round(km) !== Math.round(tracker.km)) return false;
  const at = Date.parse(tracker.at);
  return Number.isFinite(at) && nowMs - at < ACT_ODOMETER_UNCHANGED_HOURS * 3_600_000;
}
