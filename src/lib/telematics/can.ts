// Данные шины CAN (FMC150 + ECAN02) из `/v1/positions` KEPgeo — объект `can`
// (таблица AVL и шкалы — docs/v1-api.md в Telematic). Отдельно от драйвера:
// тот же разбор нужен и на входе (крон кладёт в `vehicle_positions.can`), и на
// выходе (лист машины читает колонку jsonb), а драйвер тянет за собой fetch.
//
// Правило то же, что во всём KEPgeo: чего нет — того нет. Чужой стороне на
// слово не верим: число вне физического смысла (сырая шкала вместо
// процентов, неответивший датчик) превращается в «не знаем», а не в показание,
// которое потом перепишут в акт передачи. Неизвестные ключи отбрасываются —
// колонка jsonb не должна стать свалкой всего, что однажды пришлёт провайдер.

import { MAX_ODOMETER } from "@/lib/fleet/odometer-point";

/** Откуда пробег: со щитка (AVL 87) или насчитан трекером с установки (AVL 105). */
export type CanOdometerSource = "can" | "counted";

/** Данные шины. Единица — в имени поля; поля нет — шина этого не сказала. */
export interface VehicleCan {
  /** Топливо в баке, л (AVL 84). */
  fuelLiters?: number;
  /** Топливо в баке, % (AVL 89). */
  fuelPercent?: number;
  /**
   * Топливо в баке, л — расчётное: KEPgeo считает его по проценту и объёму
   * бака из паспорта, когда литров шина не даёт. Отдельное поле, а не
   * `fuelLiters`: измеренное сравнимо с заправочным чеком, расчётное — нет.
   */
  fuelLitersEstimated?: number;
  /** Пробег, км. */
  odometerKm?: number;
  odometerSource?: CanOdometerSource;
  /** Обороты двигателя (AVL 85). */
  rpm?: number;
  /** Израсходовано с установки трекера, л (AVL 107/83). */
  fuelUsedLiters?: number;
  /** Мгновенный расход, л/ч (AVL 110). */
  fuelRateLph?: number;
  /** Моточасы, ч (AVL 102/103). */
  engineHours?: number;
  /** Температура двигателя, °C (AVL 115). */
  coolantC?: number;
  /** Нагрузка двигателя, % (AVL 114). */
  engineLoadPct?: number;
  /** AdBlue, % (AVL 111). */
  adbluePercent?: number;
  /** AdBlue, л (AVL 112). */
  adblueLiters?: number;
  /** Скорость по шине, км/ч (AVL 81). */
  canSpeedKmh?: number;
  /** Педаль газа, % (AVL 82). */
  acceleratorPct?: number;
  /** VIN (AVL 325/256). */
  vin?: string;
  /** Двери — битовая маска как есть, 0 — всё закрыто (AVL 90). */
  doors?: number;
  /** Флаги охраны — `0x` + 16 hex (AVL 132, 8 байт). */
  securityFlags?: string;
}

/** Числовые поля и их физические пределы — всё, что вне них, отбрасываем. */
const RANGES = {
  fuelLiters: [0, 2000],
  fuelLitersEstimated: [0, 2000],
  fuelPercent: [0, 100],
  // Потолок пробега — общий с формами и импортом (odometer-point.ts).
  odometerKm: [0, MAX_ODOMETER],
  rpm: [0, 10_000],
  fuelUsedLiters: [0, 10_000_000],
  fuelRateLph: [0, 500],
  engineHours: [0, 1_000_000],
  coolantC: [-60, 200],
  engineLoadPct: [0, 100],
  adbluePercent: [0, 100],
  adblueLiters: [0, 500],
  canSpeedKmh: [0, 300],
  acceleratorPct: [0, 100],
  doors: [0, 0xffffffff],
} as const satisfies Partial<Record<keyof VehicleCan, readonly [number, number]>>;

/** VIN: 17 знаков, без I, O и Q (ISO 3779). Недочитанный номер хуже пустого. */
export const VIN_RE = /^[A-HJ-NPR-Z0-9]{17}$/;

/**
 * Объект `can` из ответа KEPgeo или из колонки — проверенный. `null`, если
 * годного нет ничего: шина молчит, и лист скажет об этом одной строкой.
 */
export function parseCan(raw: unknown): VehicleCan | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const src = raw as Record<string, unknown>;
  const out: VehicleCan = {};
  for (const [key, [lo, hi]] of Object.entries(RANGES) as [keyof typeof RANGES, readonly [number, number]][]) {
    const v = src[key];
    if (typeof v === "number" && Number.isFinite(v) && v >= lo && v <= hi) out[key] = v;
  }
  // Двери — только целая маска.
  if (out.doors !== undefined && !Number.isInteger(out.doors)) delete out.doors;
  // Источник пробега — только вместе с самим пробегом и только из двух слов.
  if (out.odometerKm !== undefined) {
    out.odometerSource = src.odometerSource === "counted" ? "counted" : "can";
  }
  if (typeof src.vin === "string") {
    const vin = src.vin.trim().toUpperCase();
    if (VIN_RE.test(vin)) out.vin = vin;
  }
  if (typeof src.securityFlags === "string" && /^0x[0-9a-f]{1,16}$/i.test(src.securityFlags)) {
    out.securityFlags = src.securityFlags.toLowerCase();
  }
  return Object.keys(out).length > 0 ? out : null;
}
