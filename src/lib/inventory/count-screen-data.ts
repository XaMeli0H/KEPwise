// src/lib/inventory/count-screen-data.ts — данные экрана счёта (спек 6.3, п. 2).
//
// Одно построение для двух входов: страница `/inventory/counts/[id]/count`
// (первый рендер) и действие `refreshCountScreen` (обновление каждые 15 с и
// после отправки отметки). Обновление идёт действием, а не `router.refresh()`:
// при обрыве связи router.refresh откатывается на полную навигацию браузера, и
// экран счёта в подвале подменяется страницей «Нет соединения» (живой QA, C2).
// Действие при обрыве просто отклоняется — экран остаётся, отметки ждут в очереди.
//
// Слепой счёт: строки читаются с `forCounter` — «должно быть» вещей по
// количеству не попадает в данные вовсе.
import "server-only";
import type { OrgSessionContext } from "@/lib/auth/session";
import { loadCount } from "@/lib/inventory/count-query";
import type { EntryLite } from "@/lib/inventory/count-logic";
import { countRoleView } from "@/lib/inventory/count-roles";
import type { PickerLocation } from "@/lib/inventory/place-options";
import { loadPlaceLabels } from "@/lib/inventory/query";
import { buildPlaceTree, type PlaceNode } from "@/lib/inventory/place-tree";
import type { CountScreenData, CountScreenLine } from "@/lib/inventory/count-screen-types";

export type { CountScreenData, CountScreenLine };

/** Данные экрана счёта или null (нет такого пересчёта в фирме / нет права). */
export async function loadCountScreenData(session: OrgSessionContext, id: string): Promise<CountScreenData | null> {
  const [view, placeLabels] = await Promise.all([loadCount(session, id, { forCounter: true }), loadPlaceLabels(session)]);
  if (!view) return null;
  const { count } = view;

  // Места рамки, которые человек видит, — в порядке дерева (место-локация, её комнаты,
  // общие места). Старый пересчёт без рамки — все видимые места.
  const active = placeLabels.rows.filter((r) => !r.archived_at);
  const ordered: string[] = [];
  const walk = (nodes: PlaceNode[]) => {
    for (const n of nodes) {
      ordered.push(n.id);
      walk(n.children);
    }
  };
  walk(buildPlaceTree(active, placeLabels.locations).roots);
  const inScope = (pid: string) => !count.place_ids || count.place_ids.includes(pid);
  const scopeIds = ordered.filter(inScope);
  const places = scopeIds.map((pid) => ({ id: pid, name: placeLabels.labels.get(pid) ?? "" }));
  const visible = new Set(placeLabels.rows.map((r) => r.id));
  const createLocations: PickerLocation[] = active.flatMap((r) =>
    r.kind === "location" && r.location_org_id && inScope(r.id)
      ? [{ placeId: r.id, orgId: r.location_org_id, label: placeLabels.labels.get(r.id) ?? "" }]
      : [],
  );

  // Считающий — только строки своих мест (RLS уже так отдаёт; здесь — чтобы экран не
  // зависел от этого молча).
  const ownLines = countRoleView(view, view.lines, visible, count.place_ids).lines;

  // «Та же вещь»: отметки привязанной строки считаются в целевой.
  const sameAs = new Map<string, string>();
  for (const l of ownLines) if (l.same_as_line_id && !l.withdrawn_at) sameAs.set(l.id, l.same_as_line_id);
  const live = ownLines.filter((l) => !l.withdrawn_at && !l.same_as_line_id);
  const liveIds = new Set(live.map((l) => l.id));

  const lines: CountScreenLine[] = live.map((l) => ({
    id: l.id,
    source: l.source,
    kind: l.item_kind,
    number: l.inventory_number,
    name: l.item_name,
    serial: l.serial_number,
    unit: l.unit,
    placeId: l.place_id,
    placeName: l.place_name,
    placeDetail: l.place_detail,
    // Только у вещи по количеству и только если столбец вообще прочитан.
    expectedQty: l.item_kind === "stock" && !view.expectedHidden ? (l.expected_qty ?? null) : null,
    wasMissing: l.expected_status === "missing",
  }));

  const entries: EntryLite[] = view.entries
    .map((e) => ({
      id: e.id,
      line_id: sameAs.get(e.line_id) ?? e.line_id,
      counted_qty: Number(e.counted_qty),
      found_place_id: e.found_place_id,
      counted_by: e.counted_by,
      counter_name: e.counter_name,
      is_recount: e.is_recount,
      created_at: e.created_at,
    }))
    .filter((e) => liveIds.has(e.line_id));

  return {
    countId: count.id,
    title: count.title,
    status: count.status,
    blind: view.expectedHidden,
    instruction: count.instruction,
    lines,
    entries,
    places,
    scopePlaceIds: count.place_ids ? scopeIds : null,
    multiLocation: placeLabels.multiLocation,
    createLocations,
    role: view.role,
    reviewStarted: count.review_started_at !== null,
  };
}
