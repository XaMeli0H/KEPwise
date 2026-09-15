// src/lib/fuel-audit/query.ts — серверные выборки для аудита топлива. Растущие таблицы — только readAll.
//
// Грабля встраивания: у fuel_transactions ДВА внешних ключа на vehicles (vehicle_id и
// vehicle_override_id), поэтому `vehicles(...)` без подсказки PostgREST отвергает (PGRST201).
// Встраиваем по имени ключа.
import { createClient } from "@/lib/supabase/server";
import { readAll } from "@/lib/supabase/paged";
import type { Period } from "./period";
import type { ResolveContext } from "./resolve";
import { toNum, toNumOrNull } from "./recompute-diff";
import type { FuelInvoice, FuelPrice, FuelStation, FuelStatement, FuelTransaction } from "@/types/database";

const TX_COLUMNS =
  "id, occurred_at, occurred_local, liters, product, pump_amount_gross, net_amount, net_price, price_id, resolution, card_label_raw, card_number_raw, card_id, station_id, vehicle_id, employee_id, voided_at, void_reason, vehicle_override_id, override_note, " +
  "station:fuel_stations!fuel_transactions_station_id_fkey(short_name, name_raw), " +
  "vehicle:vehicles!fuel_transactions_vehicle_id_fkey(fleet_number, plate_number), " +
  "employee:employees!fuel_transactions_employee_id_fkey(full_name)";

export type TransactionListRow = Pick<
  FuelTransaction,
  | "id" | "occurred_at" | "occurred_local" | "liters" | "product" | "pump_amount_gross" | "net_amount" | "net_price"
  | "price_id" | "resolution" | "card_label_raw" | "card_number_raw" | "card_id" | "station_id" | "vehicle_id" | "employee_id"
  | "voided_at" | "void_reason" | "vehicle_override_id" | "override_note"
> & {
  station: { short_name: string; name_raw: string } | null;
  vehicle: { fleet_number: string; plate_number: string } | null;
  employee: { full_name: string } | null;
};

export type PriceWithStation = FuelPrice & { station: { short_name: string; name_raw: string } | null };

/** numeric из PostgREST приходит числом, но защищаемся от строки: суммы не должны склеиваться. */
function normalizeTx(row: TransactionListRow): TransactionListRow {
  return {
    ...row,
    liters: toNum(row.liters),
    pump_amount_gross: toNum(row.pump_amount_gross),
    net_amount: toNumOrNull(row.net_amount),
    net_price: toNumOrNull(row.net_price),
  };
}

function failed(what: string, error: { message: string } | null): void {
  if (error) throw new Error(`fuel-audit ${what}: ${error.message}`);
}

export async function getTransactions(orgId: string, period: Period): Promise<TransactionListRow[]> {
  const supabase = await createClient();
  const { data, error } = await readAll<TransactionListRow>((from, to) =>
    supabase.from("fuel_transactions").select(TX_COLUMNS).eq("organization_id", orgId)
      .gte("occurred_local", `${period.from}T00:00`).lte("occurred_local", `${period.to}T23:59`)
      .order("occurred_at", { ascending: false }).order("id").range(from, to)
      .overrideTypes<TransactionListRow[], { merge: false }>(),
  );
  failed("transactions", error);
  return data.map(normalizeTx);
}

export async function getTransactionCard(
  orgId: string,
  id: string,
): Promise<{ tx: TransactionListRow; neighbours: TransactionListRow[]; handoverOnDay: boolean } | null> {
  const supabase = await createClient();
  // Дженерик не пишем у maybeSingle: сторож unbounded-select узнаёт границу по `maybeSingle(`.
  const { data: raw, error } = await supabase.from("fuel_transactions").select(TX_COLUMNS)
    .eq("organization_id", orgId).eq("id", id).maybeSingle();
  failed("transaction", error);
  if (!raw) return null;
  const tx = normalizeTx(raw as unknown as TransactionListRow);
  const day = tx.occurred_local.slice(0, 10);
  const [before, after, handover] = await Promise.all([
    supabase.from("fuel_transactions").select(TX_COLUMNS).eq("organization_id", orgId).eq("card_number_raw", tx.card_number_raw)
      .lt("occurred_at", tx.occurred_at).order("occurred_at", { ascending: false }).limit(3)
      .overrideTypes<TransactionListRow[], { merge: false }>(),
    supabase.from("fuel_transactions").select(TX_COLUMNS).eq("organization_id", orgId).eq("card_number_raw", tx.card_number_raw)
      .gt("occurred_at", tx.occurred_at).order("occurred_at").limit(3)
      .overrideTypes<TransactionListRow[], { merge: false }>(),
    // Любая запись журнала карты в этот день — выдача ИЛИ возврат (ревью задачи 5).
    tx.card_id
      ? supabase.from("fuel_card_handovers").select("id").eq("organization_id", orgId).eq("card_id", tx.card_id)
          .eq("occurred_on", day).limit(1)
      : Promise.resolve({ data: [] as { id: string }[], error: null }),
  ]);
  failed("neighbours before", before.error);
  failed("neighbours after", after.error);
  failed("handover on day", handover.error);
  const neighbours = [...(before.data ?? []).slice().reverse(), ...(after.data ?? [])].map(normalizeTx);
  return { tx, neighbours, handoverOnDay: (handover.data?.length ?? 0) > 0 };
}

export async function getStatements(orgId: string): Promise<FuelStatement[]> {
  const supabase = await createClient();
  const { data, error } = await readAll<FuelStatement>((from, to) =>
    supabase.from("fuel_statements").select("*").eq("organization_id", orgId)
      .order("uploaded_at", { ascending: false }).order("id").range(from, to));
  failed("statements", error);
  return data;
}

export async function getStations(orgId: string): Promise<FuelStation[]> {
  const supabase = await createClient();
  const { data, error } = await readAll<FuelStation>((from, to) =>
    supabase.from("fuel_stations").select("*").eq("organization_id", orgId).order("name_raw").order("id").range(from, to));
  failed("stations", error);
  return data;
}

export async function getPrices(orgId: string): Promise<PriceWithStation[]> {
  const supabase = await createClient();
  const { data, error } = await readAll<PriceWithStation>((from, to) =>
    supabase.from("fuel_prices").select("*, station:fuel_stations!fuel_prices_station_id_fkey(short_name, name_raw)")
      .eq("organization_id", orgId)
      .order("valid_from", { ascending: false }).order("station_id", { nullsFirst: true }).order("id").range(from, to)
      .overrideTypes<PriceWithStation[], { merge: false }>());
  failed("prices", error);
  return data.map((p) => ({ ...p, net_price: toNum(p.net_price) }));
}

export async function getInvoice(orgId: string, provider: string, from: string, to: string): Promise<FuelInvoice | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("fuel_invoices").select("*").eq("organization_id", orgId)
    .eq("provider", provider).eq("period_from", from).eq("period_to", to).maybeSingle();
  failed("invoice", error);
  if (!data) return null;
  const inv = data as FuelInvoice;
  return { ...inv, net_total: toNum(inv.net_total), gross_total: toNumOrNull(inv.gross_total) };
}

export async function loadResolveContext(orgId: string, tz: string): Promise<ResolveContext> {
  const supabase = await createClient();
  const [cards, handovers, assignments, prices] = await Promise.all([
    readAll<ResolveContext["cards"][number]>((from, to) =>
      supabase.from("fuel_cards").select("id, card_number, status, created_at").eq("organization_id", orgId).order("id").range(from, to)),
    readAll<ResolveContext["handovers"][number]>((from, to) =>
      supabase.from("fuel_card_handovers").select("card_id, action, employee_id, occurred_on, created_at").eq("organization_id", orgId).order("id").range(from, to)),
    readAll<ResolveContext["assignments"][number]>((from, to) =>
      supabase.from("vehicle_assignments").select("employee_id, vehicle_id, assigned_at, released_at, start_known").eq("organization_id", orgId).order("id").range(from, to)),
    readAll<ResolveContext["prices"][number]>((from, to) =>
      supabase.from("fuel_prices").select("id, provider, product, valid_from, valid_to, station_id, net_price").eq("organization_id", orgId).order("id").range(from, to)),
  ]);
  // Неполный контекст дал бы «нет держателя» там, где он есть, и тихо переписал бы привязки.
  failed("context cards", cards.error);
  failed("context handovers", handovers.error);
  failed("context assignments", assignments.error);
  failed("context prices", prices.error);
  return {
    cards: cards.data,
    handovers: handovers.data,
    assignments: assignments.data,
    prices: prices.data.map((p) => ({ ...p, net_price: toNum(p.net_price) })),
    tz,
  };
}
