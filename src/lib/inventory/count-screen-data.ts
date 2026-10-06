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
import type { CountScreenData, CountScreenLine } from "@/lib/inventory/count-screen-types";

export type { CountScreenData, CountScreenLine };

/** Данные экрана счёта или null (нет такого пересчёта в активной локации / нет права). */
export async function loadCountScreenData(session: OrgSessionContext, id: string): Promise<CountScreenData | null> {
  const view = await loadCount(session, id, { forCounter: true });
  if (!view) return null;
  const { count } = view;

  // «Та же вещь»: отметки привязанной строки считаются в целевой.
  const sameAs = new Map<string, string>();
  for (const l of view.lines) if (l.same_as_line_id && !l.withdrawn_at) sameAs.set(l.id, l.same_as_line_id);
  const live = view.lines.filter((l) => !l.withdrawn_at && !l.same_as_line_id);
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
    places: view.places.filter((p) => !p.archived_at).map((p) => ({ id: p.id, name: p.name })),
    scopePlaceIds: count.place_ids,
    reviewStarted: count.review_started_at !== null,
  };
}
