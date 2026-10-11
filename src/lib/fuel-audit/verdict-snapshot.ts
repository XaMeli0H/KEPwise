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

/** Первое выросшее поле (за вычетом допуска) или null. `decided === null` — снимка нет. */
export function snapshotDelta(
  decided: Snapshot | null,
  current: Snapshot,
): { field: SnapshotField; was: number; now: number } | null {
  if (!decided) return null;
  for (const { field, tolerance } of FIELDS) {
    const was = num(decided[field]);
    const now = num(current[field]);
    if (was === null || now === null) continue; // поля нет в обоих снимках — не сравниваем
    if (now > was + tolerance) return { field, was, now };
  }
  return null;
}

/** Держится ли решение. Решение, вынесенное до миграции (снимка нет), держится. */
export function verdictStillHolds(
  _rule: string,
  decided: Snapshot | null,
  current: Snapshot,
): boolean {
  return snapshotDelta(decided, current) === null;
}
