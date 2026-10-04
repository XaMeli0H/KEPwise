// Чистая логика листа машины KEPgeo (спек 2026-09-26, § 7): что говорить о
// реле, какие сроки у ссылки клиенту, куда ведёт «Маршрут». Без I/O — всё, что
// здесь решается, проверяется тестами, а не глазами.

import type { NightSchedule } from "./kepgeo-events";
import type { VehicleCan } from "./can";
import type { PointTelemetry } from "./map";

/**
 * Смысл состояния реле (спек, «Смысл состояния реле в листе»). Ручная
 * блокировка и ночной график друг о друге не знают, и лист обязан сказать
 * человеку, что случится утром/ночью:
 *
 *  - реле поднято И стоит пометка графика → заблокирована по графику, утром
 *    график откроет сам;
 *  - реле поднято БЕЗ пометки → заблокирована вручную: график утром НЕ
 *    снимет, снять надо самому;
 *  - реле опущено → не заблокирована, даже если пометка графика висит
 *    (пометка — мета расписания, залипает до первой поездки);
 *  - реле неизвестно → так и говорим: «реле: нет данных».
 *
 * Возвращает ключ словаря; время пометки — параметром для «с HH:MM».
 */
export type RelayStateKey = "kgRelayScheduled" | "kgRelayManual" | "kgRelayOpen" | "kgRelayUnknown";

export function relayState(t: Pick<PointTelemetry, "relay" | "blockedByScheduleAt">): {
  key: RelayStateKey;
  /** Машина сейчас заблокирована (реле поднято). */
  blocked: boolean;
  /** Время пометки графика — только у «по графику». */
  since: string | null;
} {
  if (t.relay === null) return { key: "kgRelayUnknown", blocked: false, since: null };
  if (!t.relay) return { key: "kgRelayOpen", blocked: false, since: null };
  if (t.blockedByScheduleAt) return { key: "kgRelayScheduled", blocked: true, since: t.blockedByScheduleAt };
  return { key: "kgRelayManual", blocked: true, since: null };
}

/**
 * Видна ли «Разблокировать» (аудит 27.09, M1). Прячется только при ИЗВЕСТНОМ
 * «не заблокирована»: при «нет данных» (реле null) «Блокировать» видна, и
 * обратный путь должен быть виден рядом — иначе человек может запереть машину
 * и не найти, чем открыть. При read_only сохранённое реле устарело (крон фирму
 * не тянет) — кнопка видна всегда (T3).
 */
export function unblockVisible(relay: { key: RelayStateKey; blocked: boolean }, readOnly: boolean): boolean {
  return relay.blocked || readOnly || relay.key === "kgRelayUnknown";
}

/**
 * С известным ночным графиком (этап 4) «по графику» получает момент открытия
 * (спек § 7: «заблокирована по графику, откроется в HH:MM»). Правило — как у
 * планировщика Telematic (`schedule.py`, `should_be_blocked`): машина свободна
 * только в рабочие часы РАБОЧЕГО дня, а весь нерабочий день — заперта. Значит
 * откроет её начало ближайшей смены: сегодня, если смена сегодня ещё не
 * началась, иначе — первый рабочий день после (пятница вечером → понедельник
 * 06:00). Часы после полуночи у ночной смены (22:00 → 06:00) принадлежат дню,
 * в который смена началась, — как у Telematic.
 *
 * Считается в поясе графика (`tz`), а не телефона. `weekday` — ISO-день
 * (1 = пн) открытия, `null` — открытие сегодня, тогда лист говорит только время.
 * Без графика, при выключенном и при ручной блокировке — `null`. Сейчас рабочие
 * часы, а реле ещё поднято по графику — тоже `null`: планировщик откроет в
 * ближайшую минуту, назвать «в 06:00» было бы враньём про прошлое; лист
 * говорит общее «к началу работы откроет сам».
 */
export interface RelayOpening {
  time: string;
  weekday: number | null;
}

const WEEKDAY_ISO: Record<string, number> = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };

function minutesOf(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
}

/** ISO-день недели и минуты от полуночи момента в поясе; негодный пояс — Берлин. */
export function localClock(now: Date, tz: string | null | undefined): { day: number; minutes: number } {
  const fmt = (zone: string) =>
    new Intl.DateTimeFormat("en-US", { timeZone: zone, weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(now);
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = fmt(tz || "Europe/Berlin");
  } catch {
    parts = fmt("Europe/Berlin");
  }
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return { day: WEEKDAY_ISO[get("weekday")] ?? 1, minutes: Number(get("hour")) * 60 + Number(get("minute")) };
}

export function relayOpensAt(
  key: RelayStateKey,
  schedule: Pick<NightSchedule, "enabled" | "tz" | "workFrom" | "workUntil" | "workDays"> | null | undefined,
  now: Date,
): RelayOpening | null {
  if (key !== "kgRelayScheduled" || !schedule || !schedule.enabled || schedule.workDays.length === 0) return null;
  const { day, minutes } = localClock(now, schedule.tz);
  const from = minutesOf(schedule.workFrom);
  const until = minutesOf(schedule.workUntil);
  const works = (d: number) => schedule.workDays.includes(d);
  const prev = day === 1 ? 7 : day - 1;
  const inHours =
    from < until
      ? works(day) && minutes >= from && minutes < until
      : (works(day) && minutes >= from) || (works(prev) && minutes < until);
  if (inHours) return null;
  for (let k = 0; k <= 7; k++) {
    const d = ((day - 1 + k) % 7) + 1;
    if (!works(d) || (k === 0 && minutes >= from)) continue;
    return { time: schedule.workFrom, weekday: k === 0 ? null : d };
  }
  return null;
}

/** Сроки ссылки клиенту (спек § 7): 30 мин / 1 ч / 4 ч / сутки. */
export const SHARE_HOUR_OPTIONS: readonly number[] = [0.5, 1, 4, 24];

export function isShareHours(value: unknown): value is number {
  return typeof value === "number" && SHARE_HOUR_OPTIONS.includes(value);
}

/**
 * Повтор команды по той же машине раньше минуты — предупреждение, не вторая
 * команда молча (спек § 7): первая ещё может подтверждаться.
 */
export const COMMAND_REPEAT_WARN_MS = 60_000;

export function isRepeatTooSoon(lastAt: number | null, now: number): boolean {
  return lastAt !== null && now - lastAt < COMMAND_REPEAT_WARN_MS;
}

/**
 * Ссылки «Проложить маршрут» к точке машины: Apple, Google, Waze (владелец 30.09).
 * Список всех установленных карт сайт на iPhone получить не может — даём три.
 */
export function routeLinks(lat: number, lon: number): { apple: string; google: string; waze: string } {
  const to = `${lat.toFixed(6)},${lon.toFixed(6)}`;
  return {
    apple: `https://maps.apple.com/?daddr=${to}`,
    google: `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(to)}`,
    waze: `https://waze.com/ul?ll=${encodeURIComponent(to)}&navigate=yes`,
  };
}

/** Секунды пути → {h, m} для «≈ 1 ч 05 мин»; меньше минуты — одна минута. */
export function etaParts(seconds: number): { h: number; m: number } {
  const total = Math.max(1, Math.round(seconds / 60));
  return { h: Math.floor(total / 60), m: total % 60 };
}

/** Координата из браузера — число в пределах Земли; всё остальное отбрасываем. */
export function validCoord(lat: unknown, lon: unknown): lat is number {
  return (
    typeof lat === "number" && typeof lon === "number" &&
    Number.isFinite(lat) && Number.isFinite(lon) &&
    Math.abs(lat) <= 90 && Math.abs(lon) <= 180
  );
}

/**
 * Причина отказа Telematic → ключ словаря. `block`: offline | stale | moving |
 * ignition; `refresh`: offline | cooldown | daily-limit. Незнакомая причина —
 * общий отказ, текст причины остаётся в журнале команд.
 */
export function refusalKey(reason: string): string {
  switch (reason) {
    case "offline": return "kgRefuseOffline";
    case "stale": return "kgRefuseStale";
    case "moving": return "kgRefuseMoving";
    case "ignition": return "kgRefuseIgnition";
    case "cooldown": return "kgRefuseCooldown";
    case "daily-limit": return "kgRefuseDailyLimit";
    default: return "kgRefuseOther";
  }
}

/**
 * Тон записки об отказе. `offline` — серая записка, не тревога (решение
 * владельца 28.09). С конфига FMC150 v5 (04.10) трекер отмечается и на
 * стоянке раз в час и связь не закрывает, так что `offline` теперь значит
 * «давно не присылал данных», а не «стоит» — но и это не авария. Сама логика
 * отказа не меняется: блокировку без свежих данных не шлём.
 */
export function refusalTone(reason: string): "info" | "warn" {
  return reason === "offline" ? "info" : "warn";
}

// ─── Данные шины CAN (184) ────────────────────────────────────────────────
//
// Лист показывает сначала четыре главных числа (топливо в литрах и %, пробег
// со щитка, обороты, израсходовано с установки), остальное — под «Mehr».
// Здесь только решение, ЧТО и в каком виде показать; слова — ключи словаря,
// числа — через Intl по языку человека (1.450 в de, 1 450 в ru).

/** Строка блока CAN: подпись (ключ словаря), значение и — для VIN — что копировать. */
export interface CanRow {
  labelKey: string;
  /** Шаблон словаря для значения с единицей и само число; `text` — уже готовый текст. */
  value: { key: string; v: string } | { text: string };
  copy?: string;
}

/**
 * Пробег для листа: шина сильнее плоского поля. Плоский `odometerKm` (183) —
 * тоже щиток (obdOdometer), поэтому источник у него «can». «counted» —
 * насчитанный трекером с установки (AVL 105), и подпись говорит это прямо:
 * такое число в акт передачи не переписывают.
 */
export function cardOdometer(t: Pick<PointTelemetry, "odometerKm" | "can">): {
  km: number;
  labelKey: "kgRowOdometer" | "kgRowOdometerCounted";
} | null {
  const can = t.can;
  if (can?.odometerKm != null) {
    return { km: can.odometerKm, labelKey: can.odometerSource === "counted" ? "kgRowOdometerCounted" : "kgRowOdometer" };
  }
  if (t.odometerKm != null) return { km: t.odometerKm, labelKey: "kgRowOdometer" };
  return null;
}

/**
 * Литры целыми, как в приложении KEPgeo (web/src/vehicle.ts, `amount`):
 * десятые доли литра на экране ничего не решают, а два экрана с разными
 * числами — повод не верить обоим.
 */
function liters(nf: Intl.NumberFormat, v: number): string {
  return nf.format(Math.round(v));
}

/** Топливо: «30 l · 40 %», только литры или только проценты. */
export function canFuelText(can: VehicleCan, nf: Intl.NumberFormat, litersUnit: (v: string) => string): string | null {
  const l = can.fuelLiters != null ? litersUnit(liters(nf, can.fuelLiters)) : null;
  const p = can.fuelPercent != null ? `${nf.format(Math.round(can.fuelPercent))} %` : null;
  if (l && p) return `${l} · ${p}`;
  return l ?? p;
}

/** Двери: 0 — «всё закрыто», иначе код маски как есть (раскладка бит — от машины). */
export function doorsRow(doors: number): CanRow {
  return doors === 0
    ? { labelKey: "kgCanDoors", value: { key: "kgCanDoorsClosed", v: "" } }
    : { labelKey: "kgCanDoors", value: { key: "kgCanDoorsOpen", v: String(doors) } };
}

/**
 * Строки блока CAN: `main` — четыре главных, `more` — остальное. Только те,
 * у которых есть значение. Пробег в `main` не входит: он живёт в общей сетке
 * листа (`cardOdometer`), чтобы одно число не стояло на экране дважды.
 *
 * При выключенном зажигании «живые» величины двигателя не показываем: шина
 * молчит, а трекер кладёт в запись последнее, что слышал (29.09: стоящая
 * машина «на 495 об/мин»). Слать нули с выключенным зажиганием (LVCAN 45001)
 * нельзя — обнулились бы бак и пробег.
 */
export function canRows(can: VehicleCan, locale: string, ignition: boolean | null = null): { main: CanRow[]; more: CanRow[] } {
  if (ignition === false) {
    can = { ...can, rpm: undefined, fuelRateLph: undefined, engineLoadPct: undefined, canSpeedKmh: undefined, acceleratorPct: undefined };
  }
  const nf = new Intl.NumberFormat(locale, { maximumFractionDigits: 0 });
  const nf1 = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
  const main: CanRow[] = [];
  const more: CanRow[] = [];

  if (can.rpm != null) main.push({ labelKey: "kgCanRpm", value: { key: "kgCanRpmV", v: nf.format(can.rpm) } });
  if (can.fuelUsedLiters != null) {
    main.push({ labelKey: "kgCanFuelUsed", value: { key: "kgCanLitersV", v: liters(nf, can.fuelUsedLiters) } });
  }

  if (can.fuelRateLph != null) more.push({ labelKey: "kgCanFuelRate", value: { key: "kgCanRateV", v: nf1.format(can.fuelRateLph) } });
  if (can.engineHours != null) more.push({ labelKey: "kgCanEngineHours", value: { key: "kgCanHoursV", v: nf1.format(can.engineHours) } });
  if (can.coolantC != null) more.push({ labelKey: "kgCanCoolant", value: { text: `${nf.format(Math.round(can.coolantC))} °C` } });
  if (can.engineLoadPct != null) more.push({ labelKey: "kgCanEngineLoad", value: { text: `${nf.format(can.engineLoadPct)} %` } });
  if (can.adbluePercent != null || can.adblueLiters != null) {
    const parts: string[] = [];
    if (can.adblueLiters != null) parts.push(`${nf1.format(can.adblueLiters)} l`);
    if (can.adbluePercent != null) parts.push(`${nf.format(can.adbluePercent)} %`);
    more.push({ labelKey: "kgCanAdblue", value: { text: parts.join(" · ") } });
  }
  if (can.canSpeedKmh != null) more.push({ labelKey: "kgCanSpeed", value: { key: "kgSpeed", v: nf.format(can.canSpeedKmh) } });
  if (can.acceleratorPct != null) more.push({ labelKey: "kgCanAccelerator", value: { text: `${nf.format(can.acceleratorPct)} %` } });
  if (can.doors != null) more.push(doorsRow(can.doors));
  if (can.securityFlags) more.push({ labelKey: "kgCanSecurity", value: { text: can.securityFlags } });
  if (can.vin) more.push({ labelKey: "vin", value: { text: can.vin }, copy: can.vin });

  return { main, more };
}

/**
 * Ключ ссылки клиенту в журнале команд — только хвост (аудит 27.09). Ключ и
 * есть доступ: по нему `kepgeo.de/s/<ключ>` показывает машину без входа, а
 * журнал читают все с «KEPgeo: просмотр» и хранят годами. Хвоста хватает,
 * чтобы сопоставить выпуск и отзыв одной ссылки.
 */
export function shareKeyTail(key: string): string {
  const k = key.trim();
  return k.length <= 4 ? "…" : `…${k.slice(-4)}`;
}
