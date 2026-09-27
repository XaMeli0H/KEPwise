// Чтение открытых (незакрытых) повреждений машины — общий кусок для карточки
// «Повреждения» и экрана передачи автомобиля. Вынесено, чтобы не дублировать
// SQL между /fleet/[id]/damage и /fleet/replace.

import { createClient } from "@/lib/supabase/server";
import type { DamageMark, DamageType, MarkKind, SketchPoint, VehicleView } from "@/types/vehicle-inspection";
import type { HubMark } from "@/components/fleet/damage-hub";

function toMark(m: {
  view: string;
  zone_id: string;
  label: string;
  damage_type: string | null;
  mark_kind: string;
  points: SketchPoint[] | null;
}): DamageMark {
  return {
    view: m.view as VehicleView,
    zoneId: m.zone_id,
    label: m.label,
    damageType: (m.damage_type as DamageType | null) ?? null,
    markKind: m.mark_kind as MarkKind,
    points: m.points,
  };
}

type RawMarkRow = {
  id: string;
  view: string;
  zone_id: string;
  label: string;
  damage_type: string | null;
  mark_kind: string;
  points: SketchPoint[] | null;
  photo_url: string | null;
};

/** Открытые метки этой машины с СЫРЫМ путём фото (без подписи URL) + id. */
async function openMarkRows(
  supabase: Awaited<ReturnType<typeof createClient>>,
  orgId: string,
  vehicleId: string,
): Promise<RawMarkRow[]> {
  const { data: inspectionsRaw } = await supabase
    .from("vehicle_damage_inspections")
    .select(
      "id, marks:vehicle_damage_marks(id, view, zone_id, label, damage_type, mark_kind, points, photo_url)",
    )
    .eq("vehicle_id", vehicleId)
    .eq("organization_id", orgId)
    .eq("status", "submitted");

  type InspRow = { id: string; marks: RawMarkRow[] };
  const inspections = (inspectionsRaw ?? []) as unknown as InspRow[];

  const marksById = new Map<string, RawMarkRow>();
  for (const insp of inspections) {
    for (const m of insp.marks ?? []) marksById.set(m.id, m);
  }

  const { data: repairsRaw } = await supabase
    .from("vehicle_damage_repairs")
    .select("items:vehicle_damage_repair_items(mark_id)")
    .eq("vehicle_id", vehicleId)
    .eq("organization_id", orgId);
  const closedSet = new Set(
    ((repairsRaw ?? []) as unknown as { items: { mark_id: string }[] }[]).flatMap((r) =>
      (r.items ?? []).map((it) => it.mark_id),
    ),
  );

  return [...marksById.values()].filter((m) => !closedSet.has(m.id));
}

/** Для UI (мастер передачи, карточка «Повреждения»): фото — подписанный URL (1ч). */
export async function getOpenVehicleDamageMarks(orgId: string, vehicleId: string): Promise<HubMark[]> {
  const supabase = await createClient();
  const rows = await openMarkRows(supabase, orgId, vehicleId);
  // Одним пакетом, не запросом на метку (M9, 27.09).
  const paths = [...new Set(rows.map((m) => m.photo_url).filter((p): p is string => !!p))];
  const urlByPath = new Map<string, string>();
  if (paths.length) {
    const { data } = await supabase.storage.from("damage-photos").createSignedUrls(paths, 60 * 60);
    for (const item of data ?? []) if (item.path && item.signedUrl) urlByPath.set(item.path, item.signedUrl);
  }
  return rows.map((m) => {
    const mark: HubMark = { id: m.id, ...toMark(m) };
    if (m.photo_url) mark.photoUrl = urlByPath.get(m.photo_url) ?? null;
    return mark;
  });
}

/** Для отчёта (перманентный снапшот): фото — сырой путь в Storage, для photoDataUrls. */
export async function getOpenVehicleDamageMarksForReport(
  orgId: string,
  vehicleId: string,
): Promise<DamageMark[]> {
  const supabase = await createClient();
  const rows = await openMarkRows(supabase, orgId, vehicleId);
  return rows.map((m) => ({ ...toMark(m), photoUrl: m.photo_url }));
}
