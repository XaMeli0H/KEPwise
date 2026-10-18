// Разбор входа действий Warenschaden: всё, что приходит из браузера, проверяется
// здесь до первого запроса — ошибка формы не должна оставить полсохранения.
// Чистая логика без I/O; коды ошибок — ActionError, их читает клиент через `errorCode`.
import { ActionError } from "@/lib/actions/action-error";
import { parcelBase } from "@/lib/complaints/task-keys";
import { localToUtcIso } from "@/lib/fuel-audit/normalize";
import { WARENSCHADEN_FAULTS, WARENSCHADEN_FILE_KINDS, WARENSCHADEN_KINDS } from "./status";
import { ownWarenschadenPaths } from "./paths";
import type { SplitInput, SplitPreset } from "./split";
import type {
  WarenschadenDriverSource,
  WarenschadenFault,
  WarenschadenFileKind,
  WarenschadenKind,
} from "@/types/database";

export const MAX_EXTRA_PARCELS = 50;
const MAX_FILES = 40;
const DRIVER_SOURCES: readonly WarenschadenDriverSource[] = ["complaint", "plan", "manual"];
const PRESETS: readonly SplitPreset[] = ["company", "half", "driver", "custom"];

export function text(s: unknown): string {
  return typeof s === "string" ? s.trim() : "";
}

function isCalendarDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split("-").map(Number);
  const c = new Date(Date.UTC(y, m - 1, d));
  return c.getUTCFullYear() === y && c.getUTCMonth() === m - 1 && c.getUTCDate() === d;
}

export function requireDate(s: unknown): string {
  if (typeof s !== "string" || !isCalendarDate(s)) throw new ActionError("invalid_date");
  return s;
}

/** Необязательная дата бумаги: пусто — null, кривая — invalid_date. */
export function optionalDate(s: unknown): string | null {
  if (s === null || s === undefined || s === "") return null;
  return requireDate(s);
}

/**
 * Момент доставки для определения водителя: ISO с поясом (из жалобы) или местная
 * минута `YYYY-MM-DDTHH:mm` формы (в поясе фирмы). Пусто — null.
 */
export function optionalInstant(s: unknown, tz: string): string | null {
  if (s === null || s === undefined || s === "") return null;
  if (typeof s !== "string") throw new ActionError("invalid_date");
  const v = s.trim();
  const local = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})$/.exec(v);
  if (local) {
    if (!isCalendarDate(local[1]) || Number(local[2]) > 23 || Number(local[3]) > 59) throw new ActionError("invalid_date");
    return localToUtcIso(v, tz);
  }
  const zoned = /^(\d{4}-\d{2}-\d{2})T\d{2}:\d{2}(:\d{2}(\.\d{1,6})?)?(Z|[+-]\d{2}:?\d{2})$/i.exec(v);
  const t = zoned && isCalendarDate(zoned[1]) ? Date.parse(v) : NaN;
  if (Number.isNaN(t)) throw new ActionError("invalid_date");
  return new Date(t).toISOString();
}

export function requireParcel(s: unknown): string {
  const v = typeof s === "string" ? s.replace(/\s/g, "") : "";
  if (!v) throw new ActionError("parcel_required");
  return v;
}

export function requireKind(k: unknown): WarenschadenKind {
  if (typeof k !== "string" || !WARENSCHADEN_KINDS.includes(k as WarenschadenKind)) {
    throw new ActionError("invalid_payload");
  }
  return k as WarenschadenKind;
}

export function driverSourceOf(s: unknown): WarenschadenDriverSource | null {
  if (s === null || s === undefined) return null;
  if (typeof s !== "string" || !DRIVER_SOURCES.includes(s as WarenschadenDriverSource)) {
    throw new ActionError("invalid_payload");
  }
  return s as WarenschadenDriverSource;
}

export function driverIdOf(s: unknown): string | null {
  if (s === null || s === undefined || s === "") return null;
  if (typeof s !== "string") throw new ActionError("invalid_payload");
  return s;
}

/**
 * Число из формы: пусто — null; NaN, бесконечность, отрицательное и больше `max` —
 * invalid_payload (NaN иначе проходил бы проверку долей, Task 2). Два знака после запятой.
 */
export function optionalNumber(v: unknown, max: number): number | null {
  if (v === null || v === undefined) return null;
  if (typeof v !== "number" || !Number.isFinite(v) || v < 0 || v > max) throw new ActionError("invalid_payload");
  return Math.round(v * 100) / 100;
}

/** Forderung — numeric(10,2). */
export const optionalAmount = (v: unknown) => optionalNumber(v, 99_999_999.99);
/** Вес — numeric(6,2). */
export const optionalWeight = (v: unknown) => optionalNumber(v, 9_999.99);

/** Доп. посылки: без пробелов и пустых, без повторов по `parcel_base` и без основной. */
export function extraParcelsOf(list: unknown, mainParcel: string | null): string[] {
  if (list === undefined || list === null) return [];
  if (!Array.isArray(list)) throw new ActionError("invalid_payload");
  const seen = new Set(mainParcel ? [parcelBase(mainParcel)] : []);
  const out: string[] = [];
  for (const raw of list) {
    if (typeof raw !== "string") continue;
    const n = raw.replace(/\s/g, "");
    if (!n) continue;
    const base = parcelBase(n);
    if (seen.has(base)) continue;
    seen.add(base);
    out.push(n);
  }
  if (out.length > MAX_EXTRA_PARCELS) throw new ActionError("invalid_payload");
  return out;
}

/** Ключи связки (`parcel_base`) основной и доп. посылок, без повторов. */
export function parcelBasesOf(parcels: readonly unknown[]): string[] {
  const out = new Set<string>();
  for (const p of parcels) {
    if (typeof p !== "string") continue;
    const b = parcelBase(p);
    if (b) out.add(b);
  }
  return [...out].slice(0, MAX_EXTRA_PARCELS + 1);
}

/** Ключ дубля бумаги — как `client_claim_key` в базе: без пробелов, в верхнем регистре; пустой — "". */
export function claimKeyOf(no: string): string {
  return no.replace(/\s/g, "").toUpperCase();
}

/**
 * Ключи файлов из браузера: только своя папка `<org>/warenschaden/`. Чужой путь значил бы,
 * что удаление служебным ключом сотрёт файл другой фирмы (базу держит триггер 267).
 */
export function requireOwnPaths(paths: unknown, orgId: string): string[] {
  if (paths === undefined || paths === null) return [];
  if (!Array.isArray(paths) || paths.length > MAX_FILES) throw new ActionError("invalid_file_path");
  if (ownWarenschadenPaths(paths as string[], orgId).length !== paths.length) throw new ActionError("invalid_file_path");
  return [...new Set(paths as string[])];
}

/** Метки бумаг: только для путей этого входа и только известные типы. */
export function fileKindsOf(kinds: unknown, paths: readonly string[]): Record<string, WarenschadenFileKind> {
  if (kinds === undefined || kinds === null) return {};
  if (typeof kinds !== "object" || Array.isArray(kinds)) throw new ActionError("invalid_payload");
  const out: Record<string, WarenschadenFileKind> = {};
  for (const [path, kind] of Object.entries(kinds as Record<string, unknown>)) {
    if (!paths.includes(path)) continue;
    if (typeof kind !== "string" || !WARENSCHADEN_FILE_KINDS.includes(kind as WarenschadenFileKind)) {
      throw new ActionError("invalid_payload");
    }
    out[path] = kind as WarenschadenFileKind;
  }
  return out;
}

export function faultOf(f: unknown): WarenschadenFault | null {
  if (f === null || f === undefined || f === "") return null;
  if (typeof f !== "string" || !WARENSCHADEN_FAULTS.includes(f as WarenschadenFault)) {
    throw new ActionError("invalid_payload");
  }
  return f as WarenschadenFault;
}

/** «Кто погасил» из формы: пресет из списка, сумма фирмы — конечное число (NaN — invalid_payload). */
export function splitOf(split: unknown, orgId: string): SplitInput & { filePaths: string[]; comment: string } {
  if (!split || typeof split !== "object") throw new ActionError("invalid_payload");
  const s = split as Record<string, unknown>;
  if (typeof s.preset !== "string" || !PRESETS.includes(s.preset as SplitPreset)) throw new ActionError("invalid_payload");
  let companyEur: number | undefined;
  if (s.companyEur !== undefined && s.companyEur !== null) {
    if (typeof s.companyEur !== "number" || !Number.isFinite(s.companyEur)) throw new ActionError("invalid_payload");
    companyEur = s.companyEur;
  }
  return {
    preset: s.preset as SplitPreset,
    companyEur,
    faultLevel: faultOf(s.faultLevel),
    comment: text(s.comment),
    filePaths: requireOwnPaths(s.filePaths, orgId),
  };
}

/** `YYYY-MM` → первое число месяца; иначе invalid_month. */
export function monthStart(month: unknown): string {
  const m = typeof month === "string" ? /^(\d{4})-(\d{2})$/.exec(month) : null;
  if (!m || Number(m[2]) < 1 || Number(m[2]) > 12) throw new ActionError("invalid_month");
  return `${m[1]}-${m[2]}-01`;
}

/** Объединение списков путей без повторов, в порядке появления. */
export function unionPaths(a: readonly string[] | null | undefined, b: readonly string[]): string[] {
  return [...new Set([...(a ?? []), ...b])];
}
