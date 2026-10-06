// Общие чтения и сборка данных страниц пересчёта (обзор и проверка).
//
// «Заведено» или «нашлась» у строки обхода зависит от того, создал ли вещь сам
// этот пересчёт (событие `created` со ссылкой на него) — CountView этого не
// несёт, поэтому читаем события отдельно (растущая таблица — только readAll).
import "server-only";
import type { CountView } from "@/lib/inventory/count-query";
import type { EntryLite, LineLite, SignatureLite } from "@/lib/inventory/count-logic";

// Читается и маршрутом протокола (Vorläufig PDF) — живёт в count-query.ts.
export { itemsCreatedByCount } from "@/lib/inventory/count-query";

export function lineLites(view: CountView, created: Set<string>): LineLite[] {
  return view.lines.map((l) => ({
    id: l.id,
    source: l.source,
    item_id: l.item_id,
    item_kind: l.item_kind,
    place_id: l.place_id,
    expected_qty: l.expected_qty == null ? null : Number(l.expected_qty),
    expected_status: l.expected_status,
    difference_reason: l.difference_reason,
    withdrawn_at: l.withdrawn_at,
    same_as_line_id: l.same_as_line_id,
    item_existed: l.source === "added" && l.item_id !== null ? !created.has(l.item_id) : undefined,
  }));
}

export function entryLites(view: CountView): EntryLite[] {
  return view.entries.map((e) => ({
    id: e.id,
    line_id: e.line_id,
    counted_qty: Number(e.counted_qty),
    found_place_id: e.found_place_id,
    counted_by: e.counted_by,
    counter_name: e.counter_name,
    is_recount: e.is_recount,
    created_at: e.created_at,
  }));
}

export function signatureLites(view: CountView): SignatureLite[] {
  return view.signatures.map((s) => ({
    role: s.role,
    status: s.status,
    signer_user_id: s.signer_user_id,
    signer_name: s.signer_name,
    signed_at: s.signed_at,
  }));
}

export function entriesByLine(entries: EntryLite[]): Record<string, EntryLite[]> {
  const out: Record<string, EntryLite[]> = {};
  for (const e of entries) (out[e.line_id] ??= []).push(e);
  return out;
}
