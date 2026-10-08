// Дерево мест «Инвентаря» (спек 2026-10-08, §2 п.8 и §4). Чистая логика, без базы.
//
// Места живут на головной организации фирмы и бывают трёх видов: место-локация
// (по одному на локацию, без своего имени), комната внутри локации и общее место
// фирмы. Экран строит дерево только из строк, которые человек видит (RLS), а
// сколько локаций у фирмы вообще — знает отдельно: от этого зависит, показывать
// ли уровень локации.
import type { InventoryPlace } from "@/types/inventory";

export type PlaceRow = Pick<
  InventoryPlace,
  "id" | "kind" | "name" | "note" | "archived_at" | "location_org_id" | "parent_place_id"
>;

/** Локация фирмы и её подпись: головная — location_name, иначе название фирмы; депо — своё имя. */
export type LocationInfo = { orgId: string; label: string };

export type PlaceNode = PlaceRow & { label: string; fullLabel: string; children: PlaceNode[] };

/** Разделитель полной подписи: «Potsdam · Склад». */
const SEP = " · ";

function byLabel(a: { label: string }, b: { label: string }): number {
  return a.label.localeCompare(b.label, "de");
}

function locationLabel(orgId: string | null, locations: LocationInfo[]): string {
  return locations.find((l) => l.orgId === orgId)?.label ?? "";
}

/**
 * Полная подпись места для списков, выбора и снимков. Место-локация — подпись
 * локации; комната — «Локация · Комната» при нескольких локациях и просто имя
 * при одной; общее место — имя.
 */
export function placeFullLabel(
  place: PlaceRow,
  byId: Map<string, PlaceRow>,
  locations: LocationInfo[],
  multiLocation: boolean,
): string {
  if (place.kind === "location") return locationLabel(place.location_org_id, locations);
  const name = place.name ?? "";
  if (place.kind === "room" && multiLocation) {
    const orgId = place.location_org_id ?? (place.parent_place_id ? byId.get(place.parent_place_id)?.location_org_id : null) ?? null;
    const loc = locationLabel(orgId, locations);
    return loc ? `${loc}${SEP}${name}` : name;
  }
  return name;
}

/**
 * Дерево мест.
 *
 * Архивные места фильтрует вызывающий: дерево берёт переданные строки как есть
 * (для выбора места передают неархивные, для экрана управления — все).
 *
 * `locations` — ВСЕ локации фирмы (по ним решается `multiLocation = locations.length > 1`),
 * `places` — только видимые человеку строки. Место-локация, чьей локации нет в
 * `locations`, пропускается; комната без видимого места-локации — тоже.
 *
 * Несколько локаций: корни — места-локации (по подписи) с комнатами внутри, затем
 * общие места (по имени); дети — по имени.
 *
 * Одна локация: уровня локации на экране нет. Корни — комнаты (по имени) и общие
 * места (по имени), а само место-локация — только если в нём лежат вещи: дерево
 * счётчиков не знает, поэтому их передают в `opts.nonEmptyPlaceIds`. Без `opts`
 * место-локация включается всегда (чтобы выбор места мог указать на него).
 */
export function buildPlaceTree(
  places: PlaceRow[],
  locations: LocationInfo[],
  opts?: { nonEmptyPlaceIds?: Set<string> },
): { multiLocation: boolean; roots: PlaceNode[] } {
  const multiLocation = locations.length > 1;
  const byId = new Map(places.map((p) => [p.id, p] as const));
  const known = new Set(locations.map((l) => l.orgId));

  const node = (p: PlaceRow): PlaceNode => ({
    ...p,
    label: p.kind === "location" ? locationLabel(p.location_org_id, locations) : (p.name ?? ""),
    fullLabel: placeFullLabel(p, byId, locations, multiLocation),
    children: [],
  });

  const locationNodes = places
    .filter((p) => p.kind === "location" && p.location_org_id !== null && known.has(p.location_org_id))
    .map(node);
  const locationById = new Map(locationNodes.map((n) => [n.id, n] as const));

  const rooms = places
    .filter((p) => p.kind === "room" && p.parent_place_id !== null && locationById.has(p.parent_place_id))
    .map(node)
    .sort(byLabel);
  const sharedNodes = places
    .filter((p) => p.kind === "shared")
    .map(node)
    .sort(byLabel);

  if (multiLocation) {
    for (const r of rooms) locationById.get(r.parent_place_id as string)?.children.push(r);
    return { multiLocation, roots: [...locationNodes.sort(byLabel), ...sharedNodes] };
  }

  const nonEmpty = opts?.nonEmptyPlaceIds;
  const kept = locationNodes.filter((n) => !nonEmpty || nonEmpty.has(n.id));
  return { multiLocation, roots: [...kept.sort(byLabel), ...rooms, ...sharedNodes] };
}

/**
 * Выбор места для фильтра: место-локация означает «и всё, что в её комнатах», поэтому к
 * нему добавляются её комнаты (кроме архивных). Остальные id остаются как есть, без повторов.
 */
export function expandPlaceIds(selected: string[], places: PlaceRow[]): string[] {
  const out = new Set(selected);
  const locations = new Set(places.filter((p) => p.kind === "location" && selected.includes(p.id)).map((p) => p.id));
  for (const p of places) {
    if (p.kind === "room" && !p.archived_at && p.parent_place_id && locations.has(p.parent_place_id)) out.add(p.id);
  }
  return [...out];
}
