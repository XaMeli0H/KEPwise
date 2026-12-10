// История машины KEPgeo (спек 2026-09-26, § 4 «История», этап 3): чистая
// часть — пресеты периода, разбор ответов `/v1`, границы трека, CSV.
// Без I/O: всё, что здесь решается, проверяется тестами, а не глазами.
//
// Что держится:
//  - период считается в поясе фирмы: «7 дней» — с полуночи шесть дней назад,
//    а не «минус 168 часов»; так человек видит целые дни. На неделе конца
//    летнего времени такой период в последний час суток ДЛИННЕЕ 168 ч (день
//    перевода — 25 ч): 25.10 23:30 по Берлину — это 168,5 ч от полуночи 19.10,
//    и провайдер отказывал `bad-range`. Поэтому начало периода не раньше
//    «сейчас − 7×24 ч» (/qa 26.09, T1): трек не упирается в предел никогда;
//  - трек за 30 дней не просим: провайдер откажет (`bad-range`), экран сразу
//    говорит «спутник только до 7 дней» и показывает поездки, стоянки, сводку;
//  - время провайдера нормализуем: Traccar отдаёт микросекунды и «+00:00»,
//    Safari такие строки не разбирает — в браузер уходит чистый ISO;
//  - `clampedTo` — не ошибка, а объяснение: «история с 12.09, с этого дня
//    трекер у вашей фирмы» (перенос трекера = зажатая история, решение 5).
import { buildCsv } from "@/lib/export/csv";
import { DEFAULT_TIMEZONE, intlLocale, todayIn, tzOffsetMinutes } from "@/lib/i18n/datetime";
import { validCoord } from "@/lib/telematics/kepgeo-card";

export type HistoryPreset = "24h" | "7d" | "30d" | "today" | "yesterday" | "month";
/**
 * Период истории: пресет или свои даты `d:YYYY-MM-DD:YYYY-MM-DD` (владелец 28.09:
 * «выбирать нужный период»). Строкой, а не объектом: ключ кэша кусков в панели
 * и аргумент server action — одно и то же значение.
 */
export type HistoryRange = HistoryPreset | `d:${string}:${string}`;
/** Кнопки панели истории (владелец 28.09): «Вчера · Сегодня · Этот месяц», дальше «Период». 24h/7d остаются для событий. */
export const HISTORY_RANGES: readonly HistoryPreset[] = ["yesterday", "today", "month"];
const ALL_PRESETS: readonly string[] = ["24h", "7d", "30d", "today", "yesterday", "month"];

/** Предел трека у провайдера (reports.py: `route` ≤ 7 суток). */
export const TRACK_MAX_DAYS = 7;
/** Предел поездок и стоянок у провайдера (reports.py: `trips`/`stops` ≤ 92 суток). */
export const CUSTOM_MAX_DAYS = 92;

const CUSTOM_RE = /^d:(\d{4}-\d{2}-\d{2}):(\d{4}-\d{2}-\d{2})$/;

function dayNumber(date: string): number | null {
  const [y, m, d] = date.split("-").map(Number);
  const t = Date.UTC(y, m - 1, d);
  const back = new Date(t);
  // «2026-02-31» проходит регэксп — сверяем, что дата не перекатилась.
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== m - 1 || back.getUTCDate() !== d) return null;
  return t / 86_400_000;
}

export function customRange(since: string, until: string): HistoryRange {
  return `d:${since}:${until}`;
}

/** Свои даты из ключа периода; null — это пресет или кривые даты. */
export function parseCustom(range: string): { since: string; until: string; days: number } | null {
  const m = CUSTOM_RE.exec(range);
  if (!m) return null;
  const a = dayNumber(m[1]);
  const b = dayNumber(m[2]);
  if (a === null || b === null || a > b) return null;
  return { since: m[1], until: m[2], days: b - a + 1 };
}

/**
 * Проверка своих дат до запроса: порядок, «не в будущем» (по сегодняшнему дню
 * фирмы) и предел провайдера. Код — ключ словаря для строки под формой.
 */
export function validateCustom(
  since: string,
  until: string,
  today: string,
  limit: { days: number; code: string } = { days: CUSTOM_MAX_DAYS, code: "kgHistRangeTooLong" },
): { ok: true; range: HistoryRange } | { ok: false; code: string } {
  const c = parseCustom(customRange(since, until));
  if (!c || until > today) return { ok: false, code: "kgRepRangeBad" };
  if (c.days > limit.days) return { ok: false, code: limit.code };
  return { ok: true, range: customRange(since, until) };
}

export function isHistoryRange(value: unknown): value is HistoryRange {
  if (typeof value !== "string") return false;
  if (ALL_PRESETS.includes(value)) return true;
  const c = parseCustom(value);
  return c !== null && c.days <= CUSTOM_MAX_DAYS;
}

/** Трек есть только у периодов не длиннее предела провайдера. */
export function trackAllowed(range: HistoryRange): boolean {
  return rangeDays(range) <= TRACK_MAX_DAYS;
}

export function rangeDays(range: HistoryRange): number {
  if (range === "24h" || range === "today" || range === "yesterday") return 1;
  // Месяц — до 31 дня: трека за него нет, как и за 30 дней.
  if (range === "month") return 31;
  if (range === "7d") return 7;
  if (range === "30d") return 30;
  return parseCustom(range)?.days ?? Number.POSITIVE_INFINITY;
}

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

/** Календарная дата YYYY-MM-DD плюс N дней — арифметика в UTC-пространстве дат, без пояса. */
export function shiftDate(date: string, days: number): string {
  const [y, m, d] = date.split("-").map(Number);
  const at = new Date(Date.UTC(y, m - 1, d) + days * 86_400_000);
  return `${at.getUTCFullYear()}-${pad(at.getUTCMonth() + 1)}-${pad(at.getUTCDate())}`;
}

/** Полночь календарной даты в поясе фирмы как мгновение UTC. */
export function localMidnightUtc(date: string, tz: string | null): Date {
  const zone = tz && tz.trim() ? tz : DEFAULT_TIMEZONE;
  const [y, m, d] = date.split("-").map(Number);
  const guess = Date.UTC(y, m - 1, d);
  // Два шага: смещение на границе перевода часов зависит от самого момента.
  let at = guess - tzOffsetMinutes(zone, new Date(guess)) * 60_000;
  at = guess - tzOffsetMinutes(zone, new Date(at)) * 60_000;
  return new Date(at);
}

/**
 * Границы периода для `/v1`: `24h` — скользящие сутки, `7d`/`30d` — с полуночи
 * (N−1) дней назад по поясу фирмы до «сейчас». Календарные дни бывают по 25 ч
 * (осенний перевод часов), поэтому у периодов с треком (≤ TRACK_MAX_DAYS)
 * начало зажато до «сейчас − N×24 ч»: предел провайдера — в часах, не в днях.
 * Зажим срабатывает только в последний час суток недели перевода и съедает
 * первые минуты самого старого дня — незаметно для человека.
 */
export function rangeBounds(range: HistoryRange, now: Date, tz: string | null): { since: string; until: string } {
  const custom = parseCustom(range);
  if (custom) {
    // Свои даты — целые дни в поясе фирмы; сегодняшний день кончается «сейчас».
    const start = localMidnightUtc(custom.since, tz).getTime();
    const end = Math.min(localMidnightUtc(shiftDate(custom.until, 1), tz).getTime(), now.getTime());
    // Тот же зажим, что у пресетов: 7 календарных дней бывают длиннее 168 ч. Только у
    // периода ровно в предел: день и короткий период в 168 ч укладываются и так, а зажим
    // «N×24 ч» срезал у 25-часового дня перевода часов первый час (ревью стыков 11.10 —
    // с листанием по дням это стал основной путь, и ночная поездка пропадала бы).
    const floor = custom.days === TRACK_MAX_DAYS ? end - custom.days * 86_400_000 : -Infinity;
    return { since: new Date(Math.max(start, floor)).toISOString(), until: new Date(end).toISOString() };
  }
  const until = now.toISOString();
  // Сегодня, вчера и текущий месяц — календарные дни по поясу фирмы.
  if (range === "today" || range === "yesterday" || range === "month") {
    const today = todayIn(tz, now);
    if (range === "yesterday") {
      return { since: localMidnightUtc(shiftDate(today, -1), tz).toISOString(), until: localMidnightUtc(today, tz).toISOString() };
    }
    const from = range === "today" ? today : `${today.slice(0, 8)}01`;
    return { since: localMidnightUtc(from, tz).toISOString(), until };
  }
  if (range === "24h") return { since: new Date(now.getTime() - 24 * 3_600_000).toISOString(), until };
  const days = rangeDays(range);
  const start = localMidnightUtc(shiftDate(todayIn(tz, now), -(days - 1)), tz).getTime();
  const floor = days <= TRACK_MAX_DAYS ? now.getTime() - days * 86_400_000 : -Infinity;
  return { since: new Date(Math.max(start, floor)).toISOString(), until };
}

// ── Разбор ответов ────────────────────────────────────────────────────────

export interface TrackPoint {
  lat: number;
  lon: number;
  fixTime: string | null;
  speedKmh: number | null;
  courseDeg: number | null;
  ignition: boolean | null;
  moving: boolean | null;
}

export interface Trip {
  startTime: string | null;
  endTime: string | null;
  durationS: number | null;
  distanceKm: number | null;
  averageSpeedKmh: number | null;
  maxSpeedKmh: number | null;
  spentFuelLiters: number | null;
  startLat: number | null;
  startLon: number | null;
  endLat: number | null;
  endLon: number | null;
  startAddress: string | null;
  endAddress: string | null;
}

export interface Stop {
  startTime: string | null;
  endTime: string | null;
  durationS: number | null;
  lat: number | null;
  lon: number | null;
  address: string | null;
  engineHours: number | null;
  spentFuelLiters: number | null;
}

export interface VehicleSummary {
  startTime: string | null;
  endTime: string | null;
  distanceKm: number | null;
  maxSpeedKmh: number | null;
  averageSpeedKmh: number | null;
  engineHours: number | null;
  spentFuelLiters: number | null;
}

export interface TrackResult {
  points: TrackPoint[];
  /** Начало периода зажато датой назначения трекера фирме. */
  clampedTo: string | null;
}
export interface TripsResult {
  trips: Trip[];
  clampedTo: string | null;
}
export interface StopsResult {
  stops: Stop[];
  clampedTo: string | null;
}
export interface SummaryResult {
  /** null — за период у провайдера нет ни одной строки по машине. */
  summary: VehicleSummary | null;
  clampedTo: string | null;
}

function num(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}
function bool(v: unknown): boolean | null {
  return typeof v === "boolean" ? v : null;
}
function str(v: unknown): string | null {
  return typeof v === "string" && v.trim() ? v : null;
}
function rec(v: unknown): Record<string, unknown> | null {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}
function list(v: unknown): Record<string, unknown>[] {
  return Array.isArray(v) ? v.map(rec).filter((x): x is Record<string, unknown> => x !== null) : [];
}

/**
 * Время провайдера → нормализованный ISO (миллисекунды, `Z`). Traccar пишет
 * «2026-09-25T09:34:47.766000+00:00»: шесть знаков дроби Safari не разбирает,
 * поэтому дробь режем до трёх ещё до `Date.parse`.
 */
export function isoOrNull(v: unknown): string | null {
  if (typeof v !== "string" || !v) return null;
  const t = Date.parse(v.replace(/(\.\d{3})\d+/, "$1"));
  return Number.isNaN(t) ? null : new Date(t).toISOString();
}

export function parseTrack(body: unknown): TrackResult {
  const b = rec(body);
  const points: TrackPoint[] = [];
  for (const p of list(b?.points)) {
    // Точка без годного фикса на карте — берег Гвинейского залива; провайдер
    // такие не отдаёт, но контракт этого не обещает.
    if (!validCoord(p.lat, p.lon) || (p.lat === 0 && p.lon === 0)) continue;
    points.push({
      lat: p.lat as number,
      lon: p.lon as number,
      fixTime: isoOrNull(p.fixTime),
      speedKmh: num(p.speedKmh),
      courseDeg: num(p.courseDeg),
      ignition: bool(p.ignition),
      moving: bool(p.moving),
    });
  }
  return { points, clampedTo: isoOrNull(b?.clampedTo) };
}

export function parseTrips(body: unknown): TripsResult {
  const b = rec(body);
  const trips = list(b?.trips).map<Trip>((r) => ({
    startTime: isoOrNull(r.startTime),
    endTime: isoOrNull(r.endTime),
    durationS: num(r.durationS),
    distanceKm: num(r.distanceKm),
    averageSpeedKmh: num(r.averageSpeedKmh),
    maxSpeedKmh: num(r.maxSpeedKmh),
    spentFuelLiters: num(r.spentFuelLiters),
    startLat: num(r.startLat),
    startLon: num(r.startLon),
    endLat: num(r.endLat),
    endLon: num(r.endLon),
    startAddress: str(r.startAddress),
    endAddress: str(r.endAddress),
  }));
  return { trips, clampedTo: isoOrNull(b?.clampedTo) };
}

export function parseStops(body: unknown): StopsResult {
  const b = rec(body);
  const stops = list(b?.stops).map<Stop>((r) => ({
    startTime: isoOrNull(r.startTime),
    endTime: isoOrNull(r.endTime),
    durationS: num(r.durationS),
    lat: validCoord(r.lat, r.lon) ? (r.lat as number) : null,
    lon: validCoord(r.lat, r.lon) ? (r.lon as number) : null,
    address: str(r.address),
    engineHours: num(r.engineHours),
    spentFuelLiters: num(r.spentFuelLiters),
  }));
  return { stops, clampedTo: isoOrNull(b?.clampedTo) };
}

/** Сводка по одной машине: строка с её `vehicleId`; зажим — из карты `clamped`. */
export function parseSummary(body: unknown, vehicleId: string): SummaryResult {
  const b = rec(body);
  const rows = list(b?.summary);
  const r = rows.find((x) => x.vehicleId === vehicleId) ?? null;
  const clamped = rec(b?.clamped);
  return {
    summary: r
      ? {
          startTime: isoOrNull(r.startTime),
          endTime: isoOrNull(r.endTime),
          distanceKm: num(r.distanceKm),
          maxSpeedKmh: num(r.maxSpeedKmh),
          averageSpeedKmh: num(r.averageSpeedKmh),
          engineHours: num(r.engineHours),
          spentFuelLiters: num(r.spentFuelLiters),
        }
      : null,
    clampedTo: isoOrNull(clamped?.[vehicleId]),
  };
}

// ── Геометрия и итоги ─────────────────────────────────────────────────────

export interface Bounds {
  minLon: number;
  minLat: number;
  maxLon: number;
  maxLat: number;
}

/** Рамка трека для `fitBounds`; null — точек нет. */
export function trackBounds(points: readonly { lat: number; lon: number }[]): Bounds | null {
  if (points.length === 0) return null;
  let minLon = points[0].lon, maxLon = points[0].lon, minLat = points[0].lat, maxLat = points[0].lat;
  for (const p of points) {
    if (p.lon < minLon) minLon = p.lon;
    if (p.lon > maxLon) maxLon = p.lon;
    if (p.lat < minLat) minLat = p.lat;
    if (p.lat > maxLat) maxLat = p.lat;
  }
  return { minLon, minLat, maxLon, maxLat };
}

/** Итог по списку поездок для строки под списком; чего нет — считаем нулём. */
export function tripTotals(trips: readonly Trip[]): { count: number; distanceKm: number; durationS: number; spentFuelLiters: number } {
  return trips.reduce(
    (acc, t) => ({
      count: acc.count + 1,
      distanceKm: acc.distanceKm + (t.distanceKm ?? 0),
      durationS: acc.durationS + (t.durationS ?? 0),
      spentFuelLiters: acc.spentFuelLiters + (t.spentFuelLiters ?? 0),
    }),
    { count: 0, distanceKm: 0, durationS: 0, spentFuelLiters: 0 },
  );
}

/** Секунды → {h, m}; меньше минуты — одна минута, чтобы стоянка не была «0 мин». */
export function durationParts(seconds: number): { h: number; m: number } {
  const total = Math.max(1, Math.round(seconds / 60));
  return { h: Math.floor(total / 60), m: total % 60 };
}

// ── CSV ───────────────────────────────────────────────────────────────────

/** Числа в языке документа, без группировки разрядов (как у остальных CSV выгрузок). */
export function csvNumber(locale: string): (n: number) => string {
  return (n) => n.toLocaleString(intlLocale(locale), { maximumFractionDigits: 4, useGrouping: false });
}

export interface TripsCsvLabels {
  sheet: string;
  start: string;
  end: string;
  durationMin: string;
  distanceKm: string;
  avgKmh: string;
  maxKmh: string;
  fuelL: string;
  from: string;
  to: string;
  startLat: string;
  startLon: string;
  endLat: string;
  endLon: string;
}

export function tripsCsv(
  trips: readonly Trip[],
  o: { locale: string; labels: TripsCsvLabels; time: (iso: string | null) => string },
): string {
  const L = o.labels;
  return buildCsv(
    {
      sheetName: L.sheet,
      headers: [L.start, L.end, L.durationMin, L.distanceKm, L.avgKmh, L.maxKmh, L.fuelL, L.from, L.to, L.startLat, L.startLon, L.endLat, L.endLon],
      rows: trips.map((t) => [
        o.time(t.startTime),
        o.time(t.endTime),
        t.durationS === null ? null : Math.round(t.durationS / 60),
        t.distanceKm,
        t.averageSpeedKmh,
        t.maxSpeedKmh,
        t.spentFuelLiters,
        t.startAddress,
        t.endAddress,
        t.startLat,
        t.startLon,
        t.endLat,
        t.endLon,
      ]),
    },
    csvNumber(o.locale),
  );
}

export interface StopsCsvLabels {
  sheet: string;
  start: string;
  end: string;
  durationMin: string;
  place: string;
  lat: string;
  lon: string;
  engineHours: string;
  fuelL: string;
}

export function stopsCsv(
  stops: readonly Stop[],
  o: { locale: string; labels: StopsCsvLabels; time: (iso: string | null) => string },
): string {
  const L = o.labels;
  return buildCsv(
    {
      sheetName: L.sheet,
      headers: [L.start, L.end, L.durationMin, L.place, L.lat, L.lon, L.engineHours, L.fuelL],
      rows: stops.map((s) => [
        o.time(s.startTime),
        o.time(s.endTime),
        s.durationS === null ? null : Math.round(s.durationS / 60),
        s.address,
        s.lat,
        s.lon,
        s.engineHours,
        s.spentFuelLiters,
      ]),
    },
    csvNumber(o.locale),
  );
}

/** Имя файла: `kepgeo-trips-B-KEP-1011-7d-2026-09-26.csv` — без пробелов и чужих знаков. */
export function historyFileName(kind: "trips" | "stops", plate: string, range: HistoryRange, today: string): string {
  const safe = plate.replace(/[^A-Za-z0-9ÄÖÜäöüß-]+/g, "-").replace(/^-+|-+$/g, "") || "vehicle";
  const c = parseCustom(range);
  const period = c ? `${c.since}_${c.until}` : range;
  return `kepgeo-${kind}-${safe}-${period}-${today}.csv`;
}

/**
 * Куда вести камеру для трека истории (аудит 27.09, M3). Раньше вписывание
 * трека повторялось на каждом минутном обновлении страницы (в зависимостях был
 * центр машины, а он двигается): человек приближал участок — через минуту
 * карта прыгала обратно. Теперь камера двигается один раз на загруженный трек
 * (новый массив точек — новый период) и один раз к машине, пока трека нет.
 * `done` — чем камера уже была подвинута: массив точек, «center» или null.
 */
export function trackCameraMove(
  done: readonly unknown[] | "center" | null,
  points: readonly unknown[] | null,
  hasCenter: boolean,
): "fit" | "fly" | null {
  if (points && points.length > 0) return done === points ? null : "fit";
  return hasCenter && done === null ? "fly" : null;
}

// ── Лента «По порядку» (11.10) ───────────────────────────────────────────

/** Строка ленты «По порядку»: поездка или стоянка. */
export type FeedRow = {
  key: string;
  kind: "trip" | "stop";
  start: string;
  end: string | null;
  durationS: number | null;
  distanceKm: number | null;
  liters: number | null;
  /** Поездка: «откуда → куда»; стоянка: адрес или координаты. */
  place: string | null;
  lat: number | null;
  lon: number | null;
};

/** Поездки и стоянки одной лентой по времени начала; строки без времени в ленту не идут. */
export function feedRows(trips: Trip[], stops: Stop[]): FeedRow[] {
  const rows: FeedRow[] = [];
  trips.forEach((tr, i) => {
    if (!tr.startTime) return;
    rows.push({
      key: `t${i}-${tr.startTime}`,
      kind: "trip",
      start: tr.startTime,
      end: tr.endTime,
      durationS: tr.durationS,
      distanceKm: tr.distanceKm,
      liters: tr.spentFuelLiters,
      place: tr.startAddress || tr.endAddress ? `${tr.startAddress ?? "—"} → ${tr.endAddress ?? "—"}` : null,
      lat: tr.startLat,
      lon: tr.startLon,
    });
  });
  stops.forEach((st, i) => {
    if (!st.startTime) return;
    rows.push({
      key: `s${i}-${st.startTime}`,
      kind: "stop",
      start: st.startTime,
      end: st.endTime,
      durationS: st.durationS,
      distanceKm: null,
      liters: null,
      place: st.address ?? null,
      lat: st.lat,
      lon: st.lon,
    });
  });
  return rows.sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
}

/** Ответственный за машину на стоянке (решение №670): имя и постоянный адрес фото или null. */
export interface StopDriver {
  name: string;
  photoUrl: string | null;
}
