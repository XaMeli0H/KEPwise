// src/lib/actions/fuel-prices.ts — договорные цены по периодам счёта и итоги счёта провайдера.
// Гард: модуль 'fuel', запись (canEditModule — права и биллинг вместе). Второй слой — RLS 151.
// После сохранения или удаления цены — пересчёт нетто заправок (recomputeTransactions); его провал
// не отменяет сохранение, а возвращается флагом recomputed: false («Пересчитать» догонит).
// Клиенту уходят только i18n-коды ошибок; сырой текст БД — в лог сервера.
"use server";

import { revalidatePath } from "next/cache";
import { ActionError } from "@/lib/actions/action-error";
import { createClient } from "@/lib/supabase/server";
import { canEditModule, getSessionContext, hasOrgContext } from "@/lib/auth/session";
import { errorResult, trackAction } from "@/lib/activity/track-server";
import { recomputeTransactions } from "@/lib/fuel-audit/recompute-server";
import { isIsoDate, isUuid, parseMoney, parseNetPrice } from "@/lib/fuel-audit/validate";
import type { FuelProduct, SessionContext } from "@/types/database";

const PRODUCTS: readonly FuelProduct[] = ["diesel", "petrol", "electric", "adblue", "other"];
const PROVIDER_MAX = 40;
const NOTE_MAX = 500;
const INVOICE_NO_MAX = 60;

type Result = { ok: boolean; error?: string; recomputed?: boolean };

async function requireFuelEdit() {
  const session = await getSessionContext();
  if (!hasOrgContext(session)) throw new ActionError("Unauthorized");
  if (!canEditModule(session, "fuel")) throw new ActionError("Forbidden");
  return session;
}

/** Провайдер в нижнем регистре («hoyer»), как в выписках; пусто — hoyer. */
function cleanProvider(value: unknown): string {
  const p = typeof value === "string" ? value.trim().toLowerCase().slice(0, PROVIDER_MAX) : "";
  return p || "hoyer";
}

function cleanText(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

async function recompute(session: SessionContext): Promise<boolean> {
  try {
    const { failed } = await recomputeTransactions(session.organization!.id, session.organization!.timezone);
    return failed === 0;
  } catch (e) {
    console.error("[fuel-prices] recompute:", e);
    return false;
  }
}

export type PriceInput = {
  provider: string;
  product: FuelProduct;
  validFrom: string;
  validTo: string;
  stationId: string | null;
  netPrice: number;
  note?: string;
};

export async function savePrice(id: string | null, input: PriceInput): Promise<Result> {
  const session = await requireFuelEdit();
  const orgId = session.organization.id;
  if (id !== null && !isUuid(id)) return { ok: false, error: "notFound" };
  if (!PRODUCTS.includes(input.product)) return { ok: false, error: "error" };
  if (!isIsoDate(input.validFrom) || !isIsoDate(input.validTo) || input.validFrom > input.validTo) {
    return { ok: false, error: "fuelPriceBadPeriod" };
  }
  const netPrice = parseNetPrice(input.netPrice);
  if (netPrice === null) return { ok: false, error: "fuelPriceBadValue" };
  const provider = cleanProvider(input.provider);
  const supabase = await createClient();

  // Станция — своей организации и того же провайдера: исключение для чужой станции цену не найдёт.
  if (input.stationId !== null) {
    if (!isUuid(input.stationId)) return { ok: false, error: "notFound" };
    const { data: station, error } = await supabase.from("fuel_stations").select("id, provider")
      .eq("id", input.stationId).eq("organization_id", orgId).maybeSingle();
    if (error) {
      console.error("[fuel-prices] station read:", error.message);
      return { ok: false, error: "error" };
    }
    if (!station || String(station.provider).toLowerCase() !== provider) return { ok: false, error: "notFound" };
  }

  const row = {
    provider, product: input.product, valid_from: input.validFrom, valid_to: input.validTo,
    station_id: input.stationId, net_price: netPrice, note: cleanText(input.note, NOTE_MAX),
  };
  const { data, error } = id
    ? await supabase.from("fuel_prices").update(row).eq("id", id).eq("organization_id", orgId).select("id")
    : await supabase.from("fuel_prices").insert({ ...row, organization_id: orgId, created_by: session.userId }).select("id");
  if (error) {
    await trackAction(session, "saveFuelPrice", errorResult(error.code));
    if (error.code === "23P01") return { ok: false, error: "fuelPriceOverlap" };
    console.error("[fuel-prices] save:", error.message);
    return { ok: false, error: "error" };
  }
  // Ноль строк без ошибки — чужая/несуществующая цена или отказ RLS.
  if (!data?.length) return { ok: false, error: "notFound" };

  const recomputed = await recompute(session);
  await trackAction(session, "saveFuelPrice", "ok");
  revalidatePath("/fuel", "layout");
  return { ok: true, recomputed };
}

export async function deletePrice(id: string): Promise<Result> {
  const session = await requireFuelEdit();
  if (!isUuid(id)) return { ok: false, error: "notFound" };
  const supabase = await createClient();
  const { data, error } = await supabase.from("fuel_prices").delete()
    .eq("id", id).eq("organization_id", session.organization.id).select("id");
  if (error) {
    console.error("[fuel-prices] delete:", error.message);
    await trackAction(session, "deleteFuelPrice", errorResult(error.code));
    return { ok: false, error: "error" };
  }
  if (!data?.length) return { ok: false, error: "notFound" };

  const recomputed = await recompute(session);
  await trackAction(session, "deleteFuelPrice", "ok");
  revalidatePath("/fuel", "layout");
  return { ok: true, recomputed };
}

export type InvoiceInput = {
  provider: string;
  periodFrom: string;
  periodTo: string;
  invoiceNo?: string;
  netTotal: number;
  grossTotal?: number | null;
  note?: string;
};

/** Итог счёта за период: одна строка на (провайдер, период) — повторное сохранение перезаписывает. */
export async function saveInvoice(input: InvoiceInput): Promise<Result> {
  const session = await requireFuelEdit();
  if (!isIsoDate(input.periodFrom) || !isIsoDate(input.periodTo) || input.periodFrom > input.periodTo) {
    return { ok: false, error: "fuelPriceBadPeriod" };
  }
  const netTotal = parseMoney(input.netTotal);
  if (netTotal === null) return { ok: false, error: "fuelInvoiceBadValue" };
  let grossTotal: number | null = null;
  if (input.grossTotal != null) {
    grossTotal = parseMoney(input.grossTotal);
    if (grossTotal === null) return { ok: false, error: "fuelInvoiceBadValue" };
  }
  const supabase = await createClient();
  const { data, error } = await supabase.from("fuel_invoices").upsert({
    organization_id: session.organization.id, provider: cleanProvider(input.provider),
    period_from: input.periodFrom, period_to: input.periodTo, invoice_no: cleanText(input.invoiceNo, INVOICE_NO_MAX),
    net_total: netTotal, gross_total: grossTotal, note: cleanText(input.note, NOTE_MAX), created_by: session.userId,
  }, { onConflict: "organization_id,provider,period_from,period_to" }).select("id");
  if (error) {
    console.error("[fuel-prices] invoice save:", error.message);
    await trackAction(session, "saveFuelInvoice", errorResult(error.code));
    return { ok: false, error: "error" };
  }
  if (!data?.length) return { ok: false, error: "error" };
  await trackAction(session, "saveFuelInvoice", "ok");
  revalidatePath("/fuel", "layout");
  return { ok: true };
}
