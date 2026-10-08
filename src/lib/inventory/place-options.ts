// Варианты выбора места из дерева (форма вещи, перемещение, восстановление). Чистая
// логика: дерево строит сервер (`buildPlaceTree`), здесь оно только раскладывается в
// список подписей и достраивается местом, заведённым прямо в списке.
import { placeFullLabel, type PlaceNode, type PlaceRow } from "./place-tree";

export type PickerOption = { id: string; label: string };

/** Место-локация, в которую человек может завести комнату (видимое = он в ней состоит). */
export type PickerLocation = { placeId: string; orgId: string; label: string };

/**
 * Дерево плоским списком в порядке экрана. Подпись — полная («Potsdam · Склад» при
 * нескольких локациях, иначе просто имя). Архивные места и всё под ними не предлагаем.
 */
export function pickerOptions(tree: { roots: PlaceNode[] }): PickerOption[] {
  const out: PickerOption[] = [];
  const walk = (nodes: PlaceNode[]) => {
    for (const n of nodes) {
      if (n.archived_at) continue;
      out.push({ id: n.id, label: n.fullLabel });
      walk(n.children);
    }
  };
  walk(tree.roots);
  return out;
}

/**
 * Подпись только что заведённого места — по тому же правилу, что в окружающем списке:
 * комната при нескольких локациях — «Локация · Комната», общее место и комната фирмы с
 * одной локацией — имя.
 */
export function newPlaceOption(
  created: { id: string; name: string; parent: PickerLocation | null },
  multiLocation: boolean,
  locations: PickerLocation[],
): PickerOption {
  const parent = created.parent;
  const row: PlaceRow = {
    id: created.id,
    kind: parent ? "room" : "shared",
    name: created.name,
    note: null,
    archived_at: null,
    location_org_id: parent?.orgId ?? null,
    parent_place_id: parent?.placeId ?? null,
  };
  const label = placeFullLabel(
    row,
    new Map([[row.id, row]]),
    locations.map((l) => ({ orgId: l.orgId, label: l.label })),
    multiLocation,
  );
  return { id: created.id, label };
}

/**
 * Готовый плоский список (полные подписи уже посчитаны) в виде дерева для выбора места —
 * экран счёта: места пересчёта, которые человек видит, и заведённые на ходу.
 */
export function flatPickerTree(
  multiLocation: boolean,
  options: PickerOption[],
): { multiLocation: boolean; roots: PlaceNode[] } {
  return {
    multiLocation,
    roots: options.map((o) => ({
      id: o.id,
      kind: "room",
      name: o.label,
      note: null,
      archived_at: null,
      location_org_id: null,
      parent_place_id: null,
      label: o.label,
      fullLabel: o.label,
      children: [],
    })),
  };
}
