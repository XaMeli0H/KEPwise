// Строки меток из базы → DamageMark для renderSketchSvg. Поля в базе — строки и jsonb,
// поэтому каждое значение проверяется, а не приводится: мусор в points не должен
// ронять эскиз, а неизвестный вид — рисовать чужую схему.
import type { DamageMark, DamageSeverity, DamageType, MarkKind, SketchPoint, VehicleView } from "@/types/vehicle-inspection";
import type { DamageMarkRow } from "./data";

const VIEWS: readonly VehicleView[] = ["front", "rear", "left", "right", "top"];
const MARK_KINDS: readonly MarkKind[] = ["zone", "point", "line", "stroke"];
const DAMAGE_TYPES: readonly DamageType[] = ["scratch", "dent", "chip", "glass_crack", "rust", "other"];
const SEVERITIES: readonly DamageSeverity[] = ["light", "medium", "severe"];

function oneOf<T extends string>(list: readonly T[], value: unknown): value is T {
  return list.some((x) => x === value);
}

export function asVehicleView(value: unknown): VehicleView | null {
  return oneOf(VIEWS, value) ? value : null;
}

function asPoints(value: unknown): SketchPoint[] | null {
  if (!Array.isArray(value)) return null;
  const points: SketchPoint[] = [];
  for (const p of value) {
    if (typeof p !== "object" || p === null || !("x" in p) || !("y" in p)) return null;
    const { x, y } = p;
    if (typeof x !== "number" || typeof y !== "number" || !Number.isFinite(x) || !Number.isFinite(y)) return null;
    points.push({ x, y });
  }
  return points;
}

/**
 * Метки одного эскиза с номерами. Номер — позиция метки среди ВСЕХ меток её осмотра
 * (порядок таблицы раздела повреждений и файл-отчёта осмотра), а не внутри вида:
 * «3» на эскизе = третья строка таблицы.
 */
export function sketchMarks(all: DamageMarkRow[], markIds: string[]): { mark: DamageMark; num: number }[] {
  const wanted = new Set(markIds);
  const out: { mark: DamageMark; num: number }[] = [];
  for (const row of all) {
    if (!wanted.has(row.id)) continue;
    const view = asVehicleView(row.view);
    if (!view) continue;
    const num = all.filter((m) => m.inspection_id === row.inspection_id).findIndex((m) => m.id === row.id) + 1;
    out.push({
      num,
      mark: {
        view,
        zoneId: row.zone_id ?? "",
        label: row.label ?? "",
        // Легаси-строка без вида метки — метка на всю панель, геометрии не рисует.
        markKind: oneOf(MARK_KINDS, row.mark_kind) ? row.mark_kind : "zone",
        damageType: oneOf(DAMAGE_TYPES, row.damage_type) ? row.damage_type : null,
        severity: oneOf(SEVERITIES, row.severity) ? row.severity : null,
        points: asPoints(row.points),
      },
    });
  }
  return out;
}
