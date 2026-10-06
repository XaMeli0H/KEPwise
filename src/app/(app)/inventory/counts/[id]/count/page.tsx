// Экран счёта (спек 6.3, п. 2): только для людей с правкой «Инвентаря» и только
// пока пересчёт открыт. Данные читаются с `forCounter: true` — при слепом счёте
// «должно быть» вещей по количеству не попадает даже в данные страницы.
import { notFound, redirect } from "next/navigation";
import { canEditModule, getSessionContext, hasModuleAccess, type OrgSessionContext } from "@/lib/auth/session";
import { homePath } from "@/lib/auth/home";
import { loadCount } from "@/lib/inventory/count-query";
import type { EntryLite } from "@/lib/inventory/count-logic";
import { CountScreen, type CountScreenLine } from "@/components/inventory/count-screen";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function InventoryCountScreenPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ place?: string }>;
}) {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!hasModuleAccess(session, "inventory")) redirect(homePath(session));
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  if (!UUID_RE.test(id)) notFound();
  // Считают только люди с правкой (решение владельца 8); подписка «только
  // чтение» — тоже сюда: обзор покажет плашку, а не кнопки.
  if (!canEditModule(session, "inventory")) redirect(`/inventory/counts/${id}`);

  const view = await loadCount(session as OrgSessionContext, id, { forCounter: true });
  if (!view) notFound();
  const { count } = view;
  if (count.status !== "counting" && count.status !== "review") redirect(`/inventory/counts/${id}`);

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

  const places = view.places.filter((p) => !p.archived_at).map((p) => ({ id: p.id, name: p.name }));
  const initialPlace = sp.place && UUID_RE.test(sp.place) ? sp.place : null;

  return (
    <CountScreen
      countId={count.id}
      title={count.title}
      status={count.status}
      blind={view.expectedHidden}
      instruction={count.instruction}
      lines={lines}
      entries={entries}
      places={places}
      scopePlaceIds={count.place_ids}
      initialPlaceId={initialPlace}
      userId={session.userId}
      reviewStarted={count.review_started_at !== null}
    />
  );
}
