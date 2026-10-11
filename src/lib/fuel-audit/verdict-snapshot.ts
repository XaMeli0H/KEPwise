// Снимок решения (спек § 3.6): решение по находке («проверено», «чужая машина»…) выносят про
// конкретное содержание. Если находка с тем же ключом выросла — стало больше заправок, литров,
// выше расход или перепробег, — прежнее решение про это уже не говорит и гаснет.
// Чистая логика: базу трогает пересчёт в findings-server.ts.

type Snapshot = Record<string, string | number>;
export type SnapshotField = "count" | "liters" | "consumption" | "km";

// Числовые поля, которые правила реально кладут в `details`, и допуск шума округления.
// Порядок важен: snapshotDelta отдаёт первое выросшее поле в нём.
const FIELDS: readonly { field: SnapshotField; tolerance: number }[] = [
  { field: "count", tolerance: 0 },
  { field: "liters", tolerance: 0.5 },
  { field: "consumption", tolerance: 0.5 },
  { field: "km", tolerance: 1 },
];

function num(v: string | number | undefined): number | null {
  if (v === undefined) return null;
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}

type Cmp = { grown: { field: SnapshotField; was: number; now: number } | null; comparable: boolean };

// Общее сравнение. Fail-closed: поле пропускаем, только если его нет в ОБОИХ снимках; число
// лишь с одной стороны или не-число — снимки несравнимы, и решение держаться не может.
function compare(decided: Snapshot, current: Snapshot): Cmp {
  let grown: Cmp["grown"] = null;
  for (const { field, tolerance } of FIELDS) {
    const a = decided[field];
    const b = current[field];
    if (a === undefined && b === undefined) continue;
    const was = num(a);
    const now = num(b);
    if (was === null || now === null) return { grown: null, comparable: false };
    if (!grown && now > was + tolerance) grown = { field, was, now };
  }
  return { grown, comparable: true };
}

/** Первое выросшее поле (за вычетом допуска) или null (не выросло либо несравнимо). */
export function snapshotDelta(
  decided: Snapshot | null,
  current: Snapshot,
): { field: SnapshotField; was: number; now: number } | null {
  if (!decided) return null;
  return compare(decided, current).grown;
}

/** Держится ли решение. Снимка нет (вынесено до миграции) — держится; несравнимо — гаснет. */
export function verdictStillHolds(
  _rule: string, // не используется: оставлен под допуски по правилам, интерфейс задан планом
  decided: Snapshot | null,
  current: Snapshot,
): boolean {
  if (!decided) return true;
  const c = compare(decided, current);
  return c.comparable && c.grown === null;
}

type Details = Record<string, string | number | Record<string, string | number>>;
export type VerdictRow = { dedupe_key: string; rule: string; details: Details };
export type VerdictStored = {
  id: string;
  status: string;
  status_at: string | null;
  decided_details: Snapshot | null;
  details: Details | null;
};
export type VerdictLapse = {
  id: string;
  details: Details;
  /** Что пересчёт прочитал: по ним UPDATE сверяется (compare-and-set). */
  expectedStatus: string;
  expectedStatusAt: string | null;
};

/**
 * Снимок решения без следа прошлого круга. База копирует в снимок `details` целиком, а у
 * находки, решение по которой уже гасло, там лежат `prev_decided` и `prev_status`. Вложить
 * такой снимок в новый след как есть — значит растить строку на снимок с каждым кругом
 * «решили → выросла → решили». Сравнению эти ключи не нужны: оно смотрит только числа `FIELDS`.
 */
function flatSnapshot(decided: Snapshot): Snapshot {
  const out: Snapshot = {};
  for (const [key, value] of Object.entries(decided as Record<string, unknown>)) {
    if (key === "prev_decided" || key === "prev_status") continue;
    if (typeof value === "string" || typeof value === "number") out[key] = value;
  }
  return out;
}

/**
 * Выбор строк пересчёта: у каких открытых находок переносим след погашенного решения
 * (`carry`, по dedupe_key) и какие решения гаснут (`lapses`). Чистая функция.
 */
export function planVerdictLapses(
  rows: readonly VerdictRow[],
  storedByKey: ReadonlyMap<string, VerdictStored>,
): { carry: Map<string, { prev_decided: Snapshot; prev_status: string }>; lapses: VerdictLapse[] } {
  const carry = new Map<string, { prev_decided: Snapshot; prev_status: string }>();
  const lapses: VerdictLapse[] = [];
  for (const row of rows) {
    const prev = storedByKey.get(row.dedupe_key);
    if (!prev) continue;
    if (prev.status === "open") {
      const pd = prev.details?.prev_decided;
      const ps = prev.details?.prev_status;
      if (pd && typeof pd === "object" && typeof ps === "string") carry.set(row.dedupe_key, { prev_decided: flatSnapshot(pd), prev_status: ps });
    } else if (!verdictStillHolds(row.rule, prev.decided_details, row.details as Snapshot)) {
      // Триггер очистит decided_details при возврате в open — прежний снимок кладём в details.
      lapses.push({
        id: prev.id,
        details: {
          ...row.details,
          ...(prev.decided_details ? { prev_decided: flatSnapshot(prev.decided_details) } : {}),
          prev_status: prev.status,
        },
        expectedStatus: prev.status,
        expectedStatusAt: prev.status_at,
      });
    }
  }
  return { carry, lapses };
}
