// src/lib/fuel-audit/odometer-round.ts — чистая логика экрана «Обход одометра» (спек § 7, экран 4).
//
// Почему отдельным модулем, а не внутри компонента: эти же функции нужны и серверной
// странице (какой месяц открыть, какие машины показать), и клиентскому компоненту (чип
// «ок / проверь / пусто» считается ДО сохранения). Константы и функции, импортированные
// из "use client"-модуля в серверный компонент, приезжают пустыми ссылками — грабля уже
// стоила экрана мастерской, поэтому общее знание живёт в обычном модуле без I/O.
//
// Здесь нет ни одного обращения к БД и ни одного `new Date()` без параметра: «сегодня»
// приходит снаружи (на сервере — `todayIn(tz)` в поясе организации), иначе экран считал
// бы месяц по часам браузера, и водитель в другом поясе увидел бы чужой месяц.
import { kmDriven, litersPer100 } from "@/lib/fuel/calc";
import { daysInMonth } from "./period";

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

/** «2026-09» — месяц обхода. Мусор из адреса не должен доезжать до запроса. */
export function isRoundMonth(value: unknown): value is string {
  return typeof value === "string" && MONTH_RE.test(value);
}

/**
 * Месяц по умолчанию (решение 18): до 5-го числа включительно — ПРЕДЫДУЩИЙ, потом текущий.
 *
 * Смысл границы: обход делают в первые дни месяца за месяц закончившийся. Открывать
 * 2-го числа текущий месяц значило бы предлагать человеку снять показание за два дня —
 * он записал бы его как месячное, и расход за месяц посчитался бы по огрызку интервала.
 */
export function defaultRoundMonth(today: string): string {
  const day = Number(today.slice(8, 10));
  return day <= 5 ? shiftMonth(today.slice(0, 7), -1) : today.slice(0, 7);
}

/** Соседний месяц; год переносится сам. */
export function shiftMonth(month: string, delta: number): string {
  const y = Number(month.slice(0, 4));
  const m = Number(month.slice(5, 7));
  const total = y * 12 + (m - 1) + delta;
  const ny = Math.floor(total / 12);
  const nm = (total % 12) + 1;
  return `${String(ny).padStart(4, "0")}-${String(nm).padStart(2, "0")}`;
}

/** Календарные границы месяца включительно — по ним режется окно запроса. */
export function monthBounds(month: string): { from: string; to: string } {
  const y = Number(month.slice(0, 4));
  const m = Number(month.slice(5, 7));
  return { from: `${month}-01`, to: `${month}-${String(daysInMonth(y, m)).padStart(2, "0")}` };
}

/**
 * Месяц из адреса: чужой формат и будущее отбрасываем к умолчанию. Месяц вперёд не
 * предлагается вовсе — действие его всё равно отвергает (`odoMonthInvalid`), и показать
 * пустой октябрь, чтобы потом отказать при сохранении, значит обмануть дважды.
 */
export function resolveRoundMonth(raw: unknown, today: string): string {
  const max = today.slice(0, 7);
  if (isRoundMonth(raw) && raw <= max) return raw;
  return defaultRoundMonth(today);
}

export type RoundVehicleLife = {
  isArchived: boolean;
  /** Календарная дата вывода из парка в поясе организации; null — дата неизвестна. */
  archivedOn: string | null;
};

/**
 * Показывать ли машину в обходе этого месяца (решение 39): архивная видна в месяцах,
 * когда она ещё работала — иначе расход за последний месяц её жизни не посчитается
 * никогда, а именно он чаще всего и нужен при закрытии.
 *
 * Дату появления машины в парке НЕ проверяем, хотя соблазн есть: `created_at` — это
 * момент создания СТРОКИ, а не выхода машины на линию. Импорт заводит весь парк одним
 * днём, и фильтр «создана не позже месяца» опустошил бы обход за любой прошлый месяц
 * сразу после импорта шестидесяти машин.
 */
export function aliveInMonth(v: RoundVehicleLife, month: string): boolean {
  if (!v.isArchived) return true;
  // Дата вывода неизвестна (строки до того, как её начали писать): показываем. Лишняя
  // строка в списке — это пустое поле, которое человек пролистнёт; спрятанная машина
  // молча отнимает у месяца километры.
  if (!v.archivedOn) return true;
  return v.archivedOn >= monthBounds(month).from;
}

/**
 * Показание из поля ввода. Пусто — «не записали», а не ноль километров: ноль у живой
 * машины — это находка «показание не растёт» на пустом месте. Разряды пробелами и
 * точками («123 456», «123.456») убираем — именно так число выглядит в форме.
 *
 * Правило разбора то же, что в `saveOdometerRound`: экран обязан подсветить «проверь»
 * ровно там, где действие откажет, иначе человек узнаёт об отказе только после нажатия.
 */
export function parseReading(value: string): number | null | "empty" {
  const s = value.replace(/[\s.  ']/g, "");
  if (s === "") return "empty";
  if (!/^\d{1,8}$/.test(s)) return null;
  return Number(s);
}

export type ChipStatus = "empty" | "ok" | "check";

/** Прошлое показание машины и сколько суток прошло от него до момента обхода. */
export type RoundBase = { odometer: number; recordedAt: string; days: number };

/** Пороги, по которым чип решает «проверь»: подмножество настроек аудита. */
export type ChipLimits = {
  plausibleMin: number;
  plausibleMax: number;
  pMinDays: number;
  pMinKm: number;
};

export type ChipResult = {
  status: ChipStatus;
  /** Почему «проверь» — ключ словаря; у «ок» и «пусто» причины нет. */
  reasonKey?: string;
  /** Километры от прошлой точки: показываем рядом с полем, когда их можно посчитать. */
  km?: number;
  /** Расход л/100 км — его же подставляем в текст причины. */
  consumption?: number;
};

/**
 * Чип у поля ввода: «ок» / «проверь» / «пусто», считается на клиенте до сохранения.
 *
 * «Проверь» — это не запрет: показание меньше прошлого сохраняется намеренно (решение
 * 30), потому что чинят такую ошибку именно вводом. Чип лишь ловит руку до того, как
 * опечатка уедет в расход.
 *
 * Расход судим только на длинных интервалах (`pMinDays`, `pMinKm` — решение 33): на
 * окне «три дня, 40 км» коридор 5–35 л/100 км кричит на каждой второй машине, и человек
 * перестаёт читать чипы вовсе. Коридор здесь — детектор мусора, а не норма расхода
 * (решение 23): перерасход к норме машины считает правило N уже после сохранения.
 */
export function readingChip(
  value: string,
  base: RoundBase | null,
  liters: number | null,
  limits: ChipLimits,
): ChipResult {
  const parsed = parseReading(value);
  if (parsed === "empty") return { status: "empty" };
  if (parsed === null) return { status: "check", reasonKey: "odoBadReading" };
  // Ноль — пустое поле, а не показание: и действие его отвергает, и таблица с 169 не
  // примет. Чип обязан сказать это ДО нажатия, иначе человек узнаёт об отказе, потеряв
  // весь набранный обход.
  if (parsed === 0) return { status: "check", reasonKey: "odoZeroReading" };
  // Сравнивать не с чем: у машины это первое показание. Второго мнения нет — и выдумывать
  // его нельзя, «ок» здесь значит только «принимается».
  if (!base) return { status: "ok" };

  const km = kmDriven(parsed, base.odometer);
  if (km == null) return { status: "check", reasonKey: "odoCheckNotGrowing" };

  const longEnough = km >= limits.pMinKm && base.days >= limits.pMinDays;
  const consumption = liters != null && liters > 0 ? litersPer100(liters, km) : null;
  if (longEnough && consumption != null && (consumption < limits.plausibleMin || consumption > limits.plausibleMax)) {
    return { status: "check", reasonKey: "odoCheckConsumption", km, consumption };
  }
  return { status: "ok", km, ...(consumption != null ? { consumption } : {}) };
}

/**
 * Аннулировать можно только то, что ввёл человек (решение 31): `handover` — часть
 * подписанного акта, `telematics` — показание прибора. Их расхождение чинят новой
 * точкой, а не стиранием доказательства. Тот же запрет стоит стражем в БД (157) и
 * проверкой в действии — здесь он третий раз, чтобы кнопки просто не было.
 */
export function canVoidSource(source: string): boolean {
  return source === "monthly_round" || source === "manual";
}

const SOURCE_LABEL_KEY: Record<string, string> = {
  monthly_round: "odoSourceRound",
  manual: "rptSourceManual",
  handover: "rptSourceHandover",
  telematics: "rptSourceTelematics",
};

/** Подпись источника точки. Неизвестный источник называем «вручную» — врать нечем. */
export function sourceLabelKey(source: string): string {
  return SOURCE_LABEL_KEY[source] ?? "rptSourceManual";
}
