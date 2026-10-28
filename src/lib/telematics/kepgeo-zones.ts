// Зоны и отчёты KEPgeo (спек 2026-09-26, этап 5) — чистая логика без сервера:
// разбор ответов `/v1/zones` и `/v1/summary`, проверка ввода зоны, пресеты
// периода в поясе фирмы и CSV
// сводки по парку. Всё, что здесь, тестируется без базы и без Telematic.
import type { DomIconName } from "@/components/ui/app-icon";
import { buildCsv } from "@/lib/export/csv";
import type { Cell } from "@/lib/export/workbook";
import { metersBetween } from "./geo";

// ── Зоны ─────────────────────────────────────────────────────────────────────

/** Пределы радиуса — правило Telematic (409 `bad-zone` вне них). */
export const ZONE_RADIUS_MIN_M = 50;
export const ZONE_RADIUS_MAX_M = 100_000;
/** Радиус по умолчанию в форме — типичный двор депо. */
export const ZONE_RADIUS_DEFAULT_M = 300;
export const ZONE_NAME_MAX = 80;

/** Тип места (спек 2026-10-27, § 3.1): у провайдера типа нет, он живёт у нас. */
export const KEPGEO_ZONE_KINDS = ["depot", "workshop", "home", "parking", "office", "other"] as const;
export type KepgeoZoneKind = (typeof KEPGEO_ZONE_KINDS)[number];

/**
 * Тип из базы или ввода → тип кода. «customer» (клиент) жил в v0.102.0 до
 * замены на «office» (владелец 27.10, тот же вечер): строки, успевшие его
 * получить, читаются офисом, а не пропадают в «без типа».
 */
const LEGACY_ZONE_KINDS: Readonly<Record<string, KepgeoZoneKind>> = { customer: "office" };

export function zoneKindFrom(raw: unknown): KepgeoZoneKind | null {
  if (isZoneKind(raw)) return raw;
  return typeof raw === "string" ? (LEGACY_ZONE_KINDS[raw] ?? null) : null;
}

export function isZoneKind(v: unknown): v is KepgeoZoneKind {
  return typeof v === "string" && (KEPGEO_ZONE_KINDS as readonly string[]).includes(v);
}

/** Радиус «дома» по умолчанию, м. */
export const HOME_RADIUS_DEFAULT_M = 60;
/** Круги больше этого радиуса на общей карте не закрашиваем (только обводка). */
export const ZONE_FILL_MAX_RADIUS_M = 1000;
/** Радиусы, различающиеся не больше чем на столько, считаются равными. */
export const SAME_RADIUS_TOLERANCE_M = 10;

/** Цвета типов по темам — § 3.1 спека. */
export const ZONE_KIND_COLORS: Record<KepgeoZoneKind, { dark: string; light: string }> = {
  depot: { dark: "#a78bfa", light: "#7c3aed" },
  workshop: { dark: "#fbbf24", light: "#d97706" },
  home: { dark: "#f472b6", light: "#db2777" },
  parking: { dark: "#a3e635", light: "#65a30d" },
  office: { dark: "#22d3ee", light: "#0891b2" },
  other: { dark: "#9aa7bd", light: "#64748b" },
};

/** Значок типа места (рисуется и в React, и DOM-подписью на карте). */
export const ZONE_KIND_ICON: Record<KepgeoZoneKind, DomIconName> = {
  depot: "warehouse",
  workshop: "wrench",
  home: "house",
  parking: "parking",
  office: "building",
  other: "pin",
};

/**
 * Вид «Другого» (владелец 27.10, миграция 278): человек сам выбирает значок и
 * цвет, чтобы различать свои места. У остальных типов вид задан типом, и
 * выбор не хранится. Имена значков — те же, что у `AppIcon`; «pin» — по
 * умолчанию. Справочник живёт здесь, а не в CHECK (как и тип, 277).
 */
export const ZONE_OTHER_ICONS = ["pin", "fuel", "zap", "droplets", "package", "store", "flag", "coffee", "shield", "truck", "warn"] as const satisfies readonly DomIconName[];
export type ZoneOtherIcon = (typeof ZONE_OTHER_ICONS)[number];
export const ZONE_OTHER_ICON_DEFAULT: ZoneOtherIcon = "pin";

export const ZONE_OTHER_ICON_LABEL_KEY: Record<ZoneOtherIcon, string> = {
  pin: "kgZoneIconPin",
  fuel: "kgZoneIconFuel",
  zap: "kgZoneIconCharge",
  droplets: "kgZoneIconWash",
  package: "kgZoneIconParcel",
  store: "kgZoneIconShop",
  flag: "kgZoneIconMeet",
  coffee: "kgZoneIconBreak",
  shield: "kgZoneIconCheck",
  truck: "kgZoneIconLoading",
  warn: "kgZoneIconDanger",
};

/** Цвета «Другого» по темам; серый — по умолчанию (тот же, что у типа «Другое»). */
export const ZONE_OTHER_COLORS = {
  grey: { dark: "#9aa7bd", light: "#64748b" },
  red: { dark: "#f87171", light: "#dc2626" },
  orange: { dark: "#fb923c", light: "#ea580c" },
  yellow: { dark: "#facc15", light: "#ca8a04" },
  teal: { dark: "#2dd4bf", light: "#0d9488" },
  indigo: { dark: "#818cf8", light: "#4f46e5" },
  fuchsia: { dark: "#e879f9", light: "#c026d3" },
} as const satisfies Record<string, { dark: string; light: string }>;
export type ZoneOtherColor = keyof typeof ZONE_OTHER_COLORS;
export const ZONE_OTHER_COLOR_KEYS = Object.keys(ZONE_OTHER_COLORS) as ZoneOtherColor[];
export const ZONE_OTHER_COLOR_DEFAULT: ZoneOtherColor = "grey";

export const ZONE_OTHER_COLOR_LABEL_KEY: Record<ZoneOtherColor, string> = {
  grey: "kgZoneColorGrey",
  red: "kgZoneColorRed",
  orange: "kgZoneColorOrange",
  yellow: "kgZoneColorYellow",
  teal: "kgZoneColorTeal",
  indigo: "kgZoneColorIndigo",
  fuchsia: "kgZoneColorFuchsia",
};

/** Значок «Другого» из базы или ввода; незнакомое — null. */
export function zoneOtherIconFrom(raw: unknown): ZoneOtherIcon | null {
  return typeof raw === "string" && (ZONE_OTHER_ICONS as readonly string[]).includes(raw) ? (raw as ZoneOtherIcon) : null;
}

/** Цвет «Другого» из базы или ввода; незнакомое — null. */
export function zoneOtherColorFrom(raw: unknown): ZoneOtherColor | null {
  return typeof raw === "string" && Object.prototype.hasOwnProperty.call(ZONE_OTHER_COLORS, raw) ? (raw as ZoneOtherColor) : null;
}

export interface ZoneLook {
  icon: DomIconName;
  color: { dark: string; light: string };
}

/**
 * Как рисовать зону — один ответ для карты, списка и строки машины: у типов —
 * значок и цвет типа, у «Другого» (и зоны без типа) — выбранные, иначе булавка
 * и серый.
 */
export function zoneLook(z: { kind: KepgeoZoneKind | null; icon?: ZoneOtherIcon | null; color?: ZoneOtherColor | null }): ZoneLook {
  const kind = zoneKindOf(z);
  if (kind !== "other") return { icon: ZONE_KIND_ICON[kind], color: ZONE_KIND_COLORS[kind] };
  return {
    icon: z.icon ?? ZONE_OTHER_ICON_DEFAULT,
    color: ZONE_OTHER_COLORS[z.color ?? ZONE_OTHER_COLOR_DEFAULT],
  };
}

/** Один и тот же ли вид у зоны и ввода (тип, а у «Другого» — значок и цвет с умолчаниями). */
export function sameZoneLook(
  a: { kind: KepgeoZoneKind | null; icon?: ZoneOtherIcon | null; color?: ZoneOtherColor | null },
  b: { kind: KepgeoZoneKind | null; icon?: ZoneOtherIcon | null; color?: ZoneOtherColor | null },
): boolean {
  if (a.kind !== b.kind) return false;
  if (zoneKindOf(a) !== "other") return true;
  return (a.icon ?? ZONE_OTHER_ICON_DEFAULT) === (b.icon ?? ZONE_OTHER_ICON_DEFAULT) && (a.color ?? ZONE_OTHER_COLOR_DEFAULT) === (b.color ?? ZONE_OTHER_COLOR_DEFAULT);
}

export const ZONE_KIND_LABEL_KEY: Record<KepgeoZoneKind, string> = {
  depot: "kgZoneKindDepot",
  workshop: "kgZoneKindWorkshop",
  home: "kgZoneKindHome",
  parking: "kgZoneKindParking",
  office: "kgZoneKindOffice",
  other: "kgZoneKindOther",
};

export interface KepgeoZone {
  id: string;
  name: string;
  lat: number;
  lon: number;
  radiusM: number;
  /** Машины (veh_N), для которых зона действует. */
  vehicleIds: string[];
  /** Тип места; null — типа ещё нет (читается как «другое», см. zoneKindOf). */
  kind: KepgeoZoneKind | null;
  /** Значок «Другого» (278); null — по умолчанию или тип не «Другое». */
  icon: ZoneOtherIcon | null;
  /** Цвет «Другого» (278); null — по умолчанию или тип не «Другое». */
  color: ZoneOtherColor | null;
}

export function zoneKindOf(z: Pick<KepgeoZone, "kind">): KepgeoZoneKind {
  return z.kind ?? "other";
}

export interface ZoneInput {
  name: string;
  kind: KepgeoZoneKind;
  /** Только у «Другого»; у остальных типов `validateZoneInput` даёт null. */
  icon?: ZoneOtherIcon | null;
  color?: ZoneOtherColor | null;
  lat: number;
  lon: number;
  radiusM: number;
}

export type ZoneValidation = { ok: true; value: ZoneInput } | { ok: false; code: "kgZoneNameRequired" | "kgZoneBadCoords" | "kgZoneBadRadius" };

function finite(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v))) return Number(v);
  return null;
}

/** Координата на Земле: число в пределах ±90/±180. */
export function isCoord(lat: unknown, lon: unknown): boolean {
  const a = finite(lat);
  const b = finite(lon);
  return a !== null && b !== null && Math.abs(a) <= 90 && Math.abs(b) <= 180;
}

export function isZoneRadius(v: unknown): v is number {
  const n = finite(v);
  return n !== null && n >= ZONE_RADIUS_MIN_M && n <= ZONE_RADIUS_MAX_M;
}

/**
 * Проверка ввода зоны — одна и та же на клиенте (подсказка до отправки) и в
 * action (второй слой). Радиус округляется до метра: провайдер хранит целые.
 */
export function validateZoneInput(raw: unknown): ZoneValidation {
  const o = (raw ?? {}) as Record<string, unknown>;
  const name = typeof o.name === "string" ? o.name.trim().slice(0, ZONE_NAME_MAX) : "";
  if (!name) return { ok: false, code: "kgZoneNameRequired" };
  if (!isCoord(o.lat, o.lon)) return { ok: false, code: "kgZoneBadCoords" };
  if (!isZoneRadius(o.radiusM)) return { ok: false, code: "kgZoneBadRadius" };
  const kind = zoneKindFrom(o.kind) ?? "other";
  // Значок и цвет — только у «Другого» и только из справочника; иначе null (278).
  const icon = kind === "other" ? zoneOtherIconFrom(o.icon) : null;
  const color = kind === "other" ? zoneOtherColorFrom(o.color) : null;
  return {
    ok: true,
    value: { name, kind, icon, color, lat: finite(o.lat) as number, lon: finite(o.lon) as number, radiusM: Math.round(finite(o.radiusM) as number) },
  };
}

/** Одна зона из ответа провайдера; кривая строка — null, не падение всего списка. */
export function parseZone(raw: unknown): KepgeoZone | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const id = typeof o.id === "string" ? o.id : typeof o.id === "number" ? String(o.id) : "";
  const lat = finite(o.lat);
  const lon = finite(o.lon);
  const radiusM = finite(o.radiusM);
  if (!id || lat === null || lon === null || radiusM === null) return null;
  const vehicleIds = Array.isArray(o.vehicleIds) ? o.vehicleIds.filter((v): v is string => typeof v === "string") : [];
  return { id, name: typeof o.name === "string" ? o.name : "", lat, lon, radiusM, vehicleIds, kind: null, icon: null, color: null };
}

/** `GET /v1/zones` — `{zones:[…]}` по контракту; голый массив тоже принимаем. */
export function parseZones(body: unknown): KepgeoZone[] {
  const list = Array.isArray(body) ? body : body && typeof body === "object" ? (body as { zones?: unknown }).zones : null;
  if (!Array.isArray(list)) return [];
  return list.map(parseZone).filter((z): z is KepgeoZone => z !== null);
}

// ── Внутри ли зоны ───────────────────────────────────────────────────────────

export interface ZonePoint {
  lat: number;
  lon: number;
  /** Не наш трекер/дубль — в зоны не попадает. */
  unmatched: unknown;
  driverName: string | null;
  /** Давно без данных (> 72 ч): место есть, в счётчик не входит. */
  silentLong?: boolean;
}

function nameWords(s: string): string[] {
  return s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length >= 3);
}

/**
 * Зона, в которой стоит точка (спек § 4): внутри при d ≤ radiusM; из нескольких —
 * меньший радиус; при равных (±10 м) — зона с фамилией водителя в имени, иначе
 * первая по имени.
 */
export function zoneOfPoint(p: ZonePoint, zones: readonly KepgeoZone[]): KepgeoZone | null {
  if (p.unmatched) return null;
  const inside = zones.filter((z) => metersBetween(p, z) <= z.radiusM);
  if (inside.length === 0) return null;
  const minR = Math.min(...inside.map((z) => z.radiusM));
  const tied = inside.filter((z) => z.radiusM - minR <= SAME_RADIUS_TOLERANCE_M);
  if (tied.length === 1) return tied[0];
  const words = p.driverName ? nameWords(p.driverName) : [];
  if (words.length > 0) {
    const hit = tied.filter((z) => {
      const zw = nameWords(z.name);
      return words.some((w) => zw.includes(w));
    });
    if (hit.length > 0) return [...hit].sort((a, b) => a.name.localeCompare(b.name))[0];
  }
  return [...tied].sort((a, b) => a.name.localeCompare(b.name))[0];
}

/** Сколько машин в каждой зоне (ключ — id зоны); «давно без данных» не считаем, нули опускаем. */
export function zoneCounts(points: readonly ZonePoint[], zones: readonly KepgeoZone[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const p of points) {
    if (p.silentLong === true) continue;
    const z = zoneOfPoint(p, zones);
    if (z) out.set(z.id, (out.get(z.id) ?? 0) + 1);
  }
  return out;
}

/**
 * Изменилось ли то, что хранит провайдер (имя/центр/радиус); один лишь вид
 * (тип, значок, цвет) — нет.
 * `next` уже прошёл `validateZoneInput` (имя обрезано, радиус округлён), поэтому
 * `prev` нормализуем так же: зона провайдера с «Depot » или 312,4 м иначе при
 * смене одного типа «изменилась бы» и ушла бы лишним PUT.
 */
export function zoneGeometryChanged(prev: Pick<KepgeoZone, "name" | "lat" | "lon" | "radiusM">, next: ZoneInput): boolean {
  return (
    prev.name.trim().slice(0, ZONE_NAME_MAX) !== next.name ||
    prev.lat !== next.lat ||
    prev.lon !== next.lon ||
    Math.round(prev.radiusM) !== next.radiusM
  );
}

/** Зум, при котором круг заданного радиуса занимает примерно треть экрана карты. */
export function zoomForRadius(radiusM: number, lat: number): number {
  // Метров на пиксель на зуме 0 по экватору — 156 543; хотим круг ~120 px радиуса.
  const mpp = radiusM / 120 / Math.cos((lat * Math.PI) / 180);
  return Math.max(8, Math.min(17, Math.log2(156_543 / mpp)));
}

/** Ползунок радиуса — логарифмический: 0…1000 → 50 м…100 км, иначе первые 2 км сжаты в один пиксель. */
export const RADIUS_SLIDER_MAX = 1000;

export function radiusFromSlider(v: number): number {
  const t = Math.min(Math.max(v, 0), RADIUS_SLIDER_MAX) / RADIUS_SLIDER_MAX;
  const raw = ZONE_RADIUS_MIN_M * Math.pow(ZONE_RADIUS_MAX_M / ZONE_RADIUS_MIN_M, t);
  // Круглые числа: до километра — по 10 м, до 10 км — по 100 м, дальше — по километру.
  const step = raw < 1000 ? 10 : raw < 10_000 ? 100 : 1000;
  return Math.min(ZONE_RADIUS_MAX_M, Math.max(ZONE_RADIUS_MIN_M, Math.round(raw / step) * step));
}

export function sliderFromRadius(radiusM: number): number {
  const r = Math.min(Math.max(radiusM, ZONE_RADIUS_MIN_M), ZONE_RADIUS_MAX_M);
  return Math.round((Math.log(r / ZONE_RADIUS_MIN_M) / Math.log(ZONE_RADIUS_MAX_M / ZONE_RADIUS_MIN_M)) * RADIUS_SLIDER_MAX);
}

/** Подпись радиуса: до километра — метры, дальше — километры с одной десятой. */
export function radiusLabel(radiusM: number, num: (n: number, digits: number) => string): string {
  return radiusM < 1000 ? `${num(Math.round(radiusM), 0)} m` : `${num(radiusM / 1000, radiusM % 1000 === 0 ? 0 : 1)} km`;
}

// ── Период отчёта ────────────────────────────────────────────────────────────

/** Предел Telematic для `/v1/summary` (400 `bad-range` сверх него). */
export const SUMMARY_MAX_DAYS = 366;

export type RangePreset = "7d" | "month" | "prevMonth" | "quarter" | "custom";
export const RANGE_PRESETS: readonly RangePreset[] = ["7d", "month", "prevMonth", "quarter", "custom"];

const DAY_MS = 86_400_000;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function utcDay(date: string): number | null {
  if (!DATE_RE.test(date)) return null;
  const [y, m, d] = date.split("-").map(Number);
  const t = Date.UTC(y, m - 1, d);
  // «2026-02-31» пролезает через регэксп — сверяем, что дата не перекатилась.
  const back = new Date(t);
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== m - 1 || back.getUTCDate() !== d) return null;
  return t;
}

function isoDate(t: number): string {
  return new Date(t).toISOString().slice(0, 10);
}

/**
 * Границы пресета по календарю фирмы: `today` — YYYY-MM-DD в её поясе
 * (`todayIn(tz)` на сервере), чтобы в час ночи по Берлину «этот месяц» не
 * оказался прошлым. «7 дней» — сегодня и шесть до него. «Прошлый месяц» —
 * целиком, с первого по последнее число: литры и километры по месяцам.
 */
export function presetRange(preset: RangePreset, today: string): { since: string; until: string } {
  const t = utcDay(today) ?? Date.UTC(1970, 0, 1);
  const d = new Date(t);
  if (preset === "7d") return { since: isoDate(t - 6 * DAY_MS), until: today };
  if (preset === "month") return { since: isoDate(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)), until: today };
  if (preset === "prevMonth") {
    // День 0 текущего месяца — последний день прошлого; январь уходит в декабрь сам.
    return { since: isoDate(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 1)), until: isoDate(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 0)) };
  }
  if (preset === "quarter") return { since: isoDate(Date.UTC(d.getUTCFullYear(), Math.floor(d.getUTCMonth() / 3) * 3, 1)), until: today };
  return { since: isoDate(t - 6 * DAY_MS), until: today };
}

/** Часовые границы: ноль часов `date` в поясе `tz` как момент UTC. */
export function zonedMidnight(date: string, tz: string | null): Date | null {
  const guess = utcDay(date);
  if (guess === null) return null;
  const zone = tz || "Europe/Berlin";
  let parts: Record<string, string>;
  try {
    parts = new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    })
      .formatToParts(new Date(guess))
      .reduce((acc, x) => {
        acc[x.type] = x.value;
        return acc;
      }, {} as Record<string, string>);
  } catch {
    return new Date(guess);
  }
  const wall = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute), Number(parts.second));
  // Стена «впереди» UTC → пояс восточнее → полночь там наступает раньше.
  return new Date(guess - (wall - guess));
}

export type RangeValidation =
  | { ok: true; sinceIso: string; untilIso: string; days: number }
  | { ok: false; code: "kgRepRangeBad" | "kgRepRangeTooLong" };

/**
 * Даты формы → момент начала первого дня и КОНЕЦ последнего (ноль часов
 * следующего дня) в поясе фирмы. Больше 366 дней провайдер откажет — говорим
 * заранее и словами.
 */
export function summaryRange(since: string, until: string, tz: string | null): RangeValidation {
  const a = utcDay(since);
  const b = utcDay(until);
  if (a === null || b === null || a > b) return { ok: false, code: "kgRepRangeBad" };
  const days = Math.round((b - a) / DAY_MS) + 1;
  if (days > SUMMARY_MAX_DAYS) return { ok: false, code: "kgRepRangeTooLong" };
  const start = zonedMidnight(since, tz);
  const end = zonedMidnight(isoDate(b + DAY_MS), tz);
  if (!start || !end) return { ok: false, code: "kgRepRangeBad" };
  return { ok: true, sinceIso: start.toISOString(), untilIso: end.toISOString(), days };
}

// ── Сводка по парку ──────────────────────────────────────────────────────────

export interface SummaryRow {
  vehicleId: string;
  distanceKm: number;
  maxSpeedKmh: number | null;
  averageSpeedKmh: number | null;
  engineHours: number | null;
  spentFuelLiters: number | null;
}

export interface FleetSummary {
  rows: SummaryRow[];
  /** veh_N → ISO: начало периода сдвинуто к назначению трекера (история прежней фирмы не показывается). */
  clamped: Record<string, string>;
}

/** `GET /v1/summary` → строки по машинам. Машина может встретиться дважды (порции по 50) — складываем. */
export function parseSummary(body: unknown): FleetSummary {
  const o = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  const list = Array.isArray(o.summary) ? o.summary : [];
  const byId = new Map<string, SummaryRow>();
  for (const raw of list) {
    if (!raw || typeof raw !== "object") continue;
    const r = raw as Record<string, unknown>;
    const vehicleId = typeof r.vehicleId === "string" ? r.vehicleId : "";
    if (!vehicleId) continue;
    const row: SummaryRow = {
      vehicleId,
      distanceKm: finite(r.distanceKm) ?? 0,
      maxSpeedKmh: finite(r.maxSpeedKmh),
      averageSpeedKmh: finite(r.averageSpeedKmh),
      engineHours: finite(r.engineHours),
      spentFuelLiters: finite(r.spentFuelLiters),
    };
    const prev = byId.get(vehicleId);
    byId.set(vehicleId, prev ? mergeRows(prev, row) : row);
  }
  const clamped: Record<string, string> = {};
  if (o.clamped && typeof o.clamped === "object") {
    for (const [k, v] of Object.entries(o.clamped as Record<string, unknown>)) if (typeof v === "string") clamped[k] = v;
  }
  return { rows: [...byId.values()], clamped };
}

function sumOrNull(a: number | null, b: number | null): number | null {
  if (a === null && b === null) return null;
  return (a ?? 0) + (b ?? 0);
}

/** Две порции одной машины: км, часы и литры складываются; средняя — по километрам. */
function mergeRows(a: SummaryRow, b: SummaryRow): SummaryRow {
  return {
    vehicleId: a.vehicleId,
    distanceKm: a.distanceKm + b.distanceKm,
    maxSpeedKmh: a.maxSpeedKmh === null && b.maxSpeedKmh === null ? null : Math.max(a.maxSpeedKmh ?? 0, b.maxSpeedKmh ?? 0),
    averageSpeedKmh: weightedAverage([a, b]),
    engineHours: sumOrNull(a.engineHours, b.engineHours),
    spentFuelLiters: sumOrNull(a.spentFuelLiters, b.spentFuelLiters),
  };
}

/** Средняя скорость парка — взвешенная по километрам, не среднее средних. */
function weightedAverage(rows: readonly SummaryRow[]): number | null {
  let km = 0;
  let acc = 0;
  for (const r of rows) {
    if (r.averageSpeedKmh === null || r.distanceKm <= 0) continue;
    km += r.distanceKm;
    acc += r.averageSpeedKmh * r.distanceKm;
  }
  return km > 0 ? acc / km : null;
}

export interface SummaryTotals {
  vehicles: number;
  distanceKm: number;
  maxSpeedKmh: number | null;
  averageSpeedKmh: number | null;
  engineHours: number | null;
  spentFuelLiters: number | null;
}

export function summaryTotals(rows: readonly SummaryRow[]): SummaryTotals {
  const max = rows.map((r) => r.maxSpeedKmh).filter((v): v is number => v !== null);
  return {
    vehicles: rows.length,
    distanceKm: rows.reduce((s, r) => s + r.distanceKm, 0),
    maxSpeedKmh: max.length ? Math.max(...max) : null,
    averageSpeedKmh: weightedAverage(rows),
    engineHours: rows.reduce<number | null>((s, r) => sumOrNull(s, r.engineHours), null),
    spentFuelLiters: rows.reduce<number | null>((s, r) => sumOrNull(s, r.spentFuelLiters), null),
  };
}

/** Строки отчёта — по километрам вниз: кто больше ездил, тот сверху. */
export function sortSummary(rows: readonly SummaryRow[], plateOf: (vehicleId: string) => string): SummaryRow[] {
  return [...rows].sort((a, b) => b.distanceKm - a.distanceKm || plateOf(a.vehicleId).localeCompare(plateOf(b.vehicleId)));
}

export interface SummaryCsvLabels {
  sheet: string;
  vehicle: string;
  km: string;
  max: string;
  avg: string;
  hours: string;
  fuel: string;
  from: string;
  total: string;
}

/**
 * CSV сводки: разделитель «;», числа — в языке документа (`num`), итоговая
 * строка последней. Колонка «данные с» — дата зажима по назначению трекера,
 * пустая у тех, кого не зажимали.
 */
export function buildSummaryCsv(
  summary: FleetSummary,
  labels: SummaryCsvLabels,
  plateOf: (vehicleId: string) => string,
  num: (n: number) => string,
  dateOf: (iso: string) => string,
): string {
  const rows = sortSummary(summary.rows, plateOf);
  const totals = summaryTotals(rows);
  const line = (r: SummaryRow): Cell[] => [
    plateOf(r.vehicleId),
    r.distanceKm,
    r.maxSpeedKmh,
    r.averageSpeedKmh,
    r.engineHours,
    r.spentFuelLiters,
    summary.clamped[r.vehicleId] ? dateOf(summary.clamped[r.vehicleId]) : "",
  ];
  return buildCsv(
    {
      sheetName: labels.sheet,
      headers: [labels.vehicle, labels.km, labels.max, labels.avg, labels.hours, labels.fuel, labels.from],
      rows: [
        ...rows.map(line),
        [labels.total, totals.distanceKm, totals.maxSpeedKmh, totals.averageSpeedKmh, totals.engineHours, totals.spentFuelLiters, ""],
      ],
    },
    num,
  );
}

/** Имя файла: `kepgeo-2026-09-01_2026-09-26.csv` — по датам формы, без пояса. */
export function summaryFileName(since: string, until: string): string {
  return `kepgeo-${since}_${until}.csv`;
}

/**
 * Зона при отдалении (решение владельца 28–29.10): пока в кадре больше этого по широте
 * (≈6,5 км север–юг — несколько районов), зона — один значок, закреплённый в её центре,
 * круг не рисуется. Приблизил вплотную — круг и подпись «значок · имя · число» над ним.
 * Иначе над городом подписи наползали друг на друга, а при зуме «летали» вокруг кругов.
 */
export const ZONE_LABEL_COMPACT_SPAN_DEG = 0.06;

/** Компактная подпись (только значок) при видимом охвате карты `latitudeDelta` градусов. */
export function zoneLabelCompact(latitudeDelta: number): boolean {
  return latitudeDelta >= ZONE_LABEL_COMPACT_SPAN_DEG;
}
