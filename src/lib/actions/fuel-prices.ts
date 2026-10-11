// src/lib/actions/fuel-prices.ts — договорные цены по периодам счёта и итоги счёта провайдера.
// Гард: модуль 'fuel', запись (canEditModule — права и биллинг вместе) в ТЕКУЩЕЙ локации.
// Второй слой — RLS 230: право «Топливо» хотя бы в одной локации компании.
// Цены, станции и итоги счетов — одни на фирму (решение владельца 3, 06.10): пишутся под
// голову компании (`fuelOrgId`), из какой бы локации их ни правили.
// После сохранения или удаления цены — пересчёт нетто заправок (recomputeTransactions); его провал
// не отменяет сохранение, а возвращается флагом recomputed: false — экран показывает
// предупреждение с кнопкой «Повторить» (`recomputeAuditNow`).
// Ручной итог счёта (`saveInvoice` / `clearInvoice`) вносят в шаге 1 экрана месяца; в закрытом
// месяце его не правят (`invoiceRefusal`).
// Клиенту уходят только i18n-коды ошибок; сырой текст БД — в лог сервера.
"use server";

import { revalidatePath } from "next/cache";
import { ActionError } from "@/lib/actions/action-error";
import { createClient } from "@/lib/supabase/server";
import { canEditModule, getSessionContext, hasOrgContext, refuseEdit } from "@/lib/auth/session";
import { errorResult, trackAction } from "@/lib/activity/track-server";
import { recomputeTransactions } from "@/lib/fuel-audit/recompute-server";
import { halvesBetween, recomputeFindingsQuietly } from "@/lib/fuel-audit/findings-server";
import { reopenClosedMonths } from "@/lib/fuel-audit/month-reopen-server";
import { fillsRefusal } from "@/lib/fuel-audit/month-gate-server";
import { fillGate, invoiceHalfMonth } from "@/lib/fuel-audit/month-actions";
import { isIsoDate, isUuid, parseInvoiceTotal, parseNetPrice } from "@/lib/fuel-audit/validate";
import { recordAuditEvent } from "@/lib/audit/log";
import { STATION_SHORT_MAX } from "@/lib/fuel-audit/station-name";
import { fuelOrgId } from "@/lib/fuel-audit/fuel-org";
import type { FuelProduct, SessionContext } from "@/types/database";

const PRODUCTS: readonly FuelProduct[] = ["diesel", "petrol", "electric", "adblue", "other"];
const PROVIDER_MAX = 40;
const NOTE_MAX = 500;
const INVOICE_NO_MAX = 60;

type Result = { ok: boolean; error?: string; recomputed?: boolean };

async function requireFuelEdit() {
  const session = await getSessionContext();
  if (!hasOrgContext(session)) throw new ActionError("Unauthorized");
  if (!canEditModule(session, "fuel")) throw refuseEdit(session);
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

/** Колонки цены для журнала: событие должно показывать, что именно поменяли в деньгах. */
const PRICE_COLUMNS = "id, provider, product, valid_from, valid_to, station_id, net_price, note";
// `source`, `statement_id`, сбор и литры по продуктам — в снимок журнала: они есть только
// у итога из документа, и без них удалённую строку не восстановить даже руками.
const INVOICE_COLUMNS =
  "id, provider, period_from, period_to, invoice_no, net_total, gross_total, note, created_by, source, statement_id, fee_total, liters_by_product";

/**
 * Событие в audit_log. Цена и итог счёта влияют на деньги, поэтому «кто и на что поменял» должно
 * остаться (решение 23). Сама строка уже записана: провал журнала её не отменяет — иначе правка
 * цены зависела бы от таблицы журнала. Пишем в лог сервера, чтобы пропуск не был тихим.
 * Событие — в журнал ТЕКУЩЕЙ локации, а не головы: журнал принимает запись только от члена
 * организации (политика audit_log), а человек депо членом головы может и не быть.
 */
async function auditMoney(
  session: SessionContext,
  entityType: "fuel_price" | "fuel_invoice",
  entityId: string,
  action: string,
  payload: Record<string, unknown>,
): Promise<void> {
  try {
    await recordAuditEvent({
      organizationId: session.organization!.id, actorId: session.userId,
      entityType, entityId, action, payload,
    });
  } catch (e) {
    console.error(`[fuel-prices] audit ${action} failed:`, entityId, e);
  }
}

/** `halves` — половины счёта, которых коснулась цена: у правки это и новый период, и прежний. */
async function recompute(session: SessionContext, halves: string[]): Promise<boolean> {
  try {
    // Цены общие — пересчёт всей компании одним проходом по голове (230).
    const { failed } = await recomputeTransactions(session.organization!.id, session.organization!.timezone);
    // Цена снимает и ставит находку «цена не задана» у строк своего периода — считаем их
    // после привязки, по затронутым половинам счёта.
    await recomputeFindingsQuietly(fuelOrgId(session), session.organization!.timezone, "fuel-prices", { halves });
    return failed === 0;
  } catch (e) {
    console.error("[fuel-prices] recompute:", e);
    return false;
  }
}

/**
 * Итог счёта поправили (`invoice_total_changed`) или убрали (`file_rolled_back` — счёт пропал)
 * руками: закрытый месяц этой половины с новым расхождением открывается снова (§ 3.7). Находки от итога счёта не зависят, поэтому пересчёта нет — только
 * проверка месяца. Звать ПОСЛЕ подтверждённой записи; отказ итог не отменяет — он в логе, а
 * месяц и без события показывается «открыт снова».
 */
async function reopenAfterInvoiceEdit(
  session: SessionContext,
  code: "invoice_total_changed" | "file_rolled_back",
  periodFrom: string,
  periodTo: string,
  invoiceNo: string | null,
): Promise<void> {
  try {
    await reopenClosedMonths(fuelOrgId(session), session.organization!.timezone, halvesBetween(periodFrom, periodTo), {
      code, docFrom: periodFrom, docTo: periodTo, docNo: invoiceNo || undefined,
    });
  } catch (e) {
    console.error("[fuel-prices] month reopen:", e);
  }
}

/**
 * Ворота ручного итога счёта: итог — данные шага 1 месяца, и в закрытом месяце его не правят,
 * как и пометки (`fuelMonthOpenFirst`; месяц, закрытый по журналу, но с хвостами, сначала
 * открывает система). Правило — как у карточки заправки (`fillGate`): месяц до начала аудита
 * вне аудита и правится.
 *
 * МЕСЯЦ ВОРОТ — ИЗ ТОГО ЖЕ ПЕРИОДА, ЧТО ПИШЕТСЯ. Отдельного «месяца» клиент не присылает:
 * он выводится здесь из `periodFrom` / `periodTo`, по которым действие дальше делает upsert
 * или delete (строка итога ищется по провайдеру и периоду, не по id). Период обязан быть ровно
 * одной половиной счёта (`invoiceHalfMonth`): период через границу месяца или произвольный
 * отрезок — отказ, иначе итог «с 16 августа по 15 сентября» правил бы закрытый месяц мимо ворот.
 * ВЫЗЫВАТЬ ТОЛЬКО ПОСЛЕ ГАРДА и после отказов, не требующих записи: ворота могут дописать в
 * журнал «открыт снова».
 */
async function invoiceRefusal(session: Parameters<typeof fillsRefusal>[0], periodFrom: string, periodTo: string): Promise<string | null> {
  const month = invoiceHalfMonth(periodFrom, periodTo);
  if (!month) return "fuelPriceBadPeriod";
  return fillsRefusal(session, [`${month}-01`], fillGate);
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
  const fuelOrg = fuelOrgId(session);
  if (id !== null && !isUuid(id)) return { ok: false, error: "notFound" };
  if (!PRODUCTS.includes(input.product)) return { ok: false, error: "error" };
  if (!isIsoDate(input.validFrom) || !isIsoDate(input.validTo) || input.validFrom > input.validTo) {
    return { ok: false, error: "fuelPriceBadPeriod" };
  }
  const netPrice = parseNetPrice(input.netPrice);
  if (netPrice === null) return { ok: false, error: "fuelPriceBadValue" };
  const provider = cleanProvider(input.provider);
  const supabase = await createClient();

  // Станция — своей фирмы и того же провайдера: исключение для чужой станции цену не найдёт.
  // Слитый дубль (231) — тоже «не найдено»: его в выборе нет, а цена на нём всё равно уехала
  // бы триггером на оставшуюся станцию, и человек увидел бы не то, что сохранял.
  if (input.stationId !== null) {
    if (!isUuid(input.stationId)) return { ok: false, error: "notFound" };
    const { data: station, error } = await supabase.from("fuel_stations").select("id, provider, merged_into")
      .eq("id", input.stationId).eq("organization_id", fuelOrg).maybeSingle();
    if (error) {
      console.error("[fuel-prices] station read:", error.message);
      return { ok: false, error: "error" };
    }
    if (!station || station.merged_into || String(station.provider).toLowerCase() !== provider) return { ok: false, error: "notFound" };
  }

  // Прежние значения — до записи: после неё сравнивать уже не с чем.
  let before: Record<string, unknown> | null = null;
  if (id) {
    const { data: old, error: oldErr } = await supabase.from("fuel_prices").select(PRICE_COLUMNS)
      .eq("id", id).eq("organization_id", fuelOrg).maybeSingle();
    if (oldErr) {
      console.error("[fuel-prices] before read:", oldErr.message);
      return { ok: false, error: "error" };
    }
    if (!old) return { ok: false, error: "notFound" };
    before = old as Record<string, unknown>;
  }

  const row = {
    provider, product: input.product, valid_from: input.validFrom, valid_to: input.validTo,
    station_id: input.stationId, net_price: netPrice, note: cleanText(input.note, NOTE_MAX),
  };
  const { data, error } = id
    ? await supabase.from("fuel_prices").update(row).eq("id", id).eq("organization_id", fuelOrg).select("id")
    : await supabase.from("fuel_prices").insert({ ...row, organization_id: fuelOrg, created_by: session.userId }).select("id");
  if (error) {
    await trackAction(session, "saveFuelPrice", errorResult(error.code));
    if (error.code === "23P01") return { ok: false, error: "fuelPriceOverlap" };
    console.error("[fuel-prices] save:", error.message);
    return { ok: false, error: "error" };
  }
  // Ноль строк без ошибки — чужая/несуществующая цена или отказ RLS.
  if (!data?.length) return { ok: false, error: "notFound" };

  await auditMoney(session, "fuel_price", data[0].id as string, id ? "price_updated" : "price_created",
    { before, after: row });
  // Прежний период тоже: строки, выпавшие из-под передвинутой цены, иначе остались бы с
  // находкой, которой больше нет.
  const recomputed = await recompute(session, [
    ...halvesBetween(input.validFrom, input.validTo),
    ...(before ? halvesBetween(String(before.valid_from ?? ""), String(before.valid_to ?? "")) : []),
  ]);
  await trackAction(session, "saveFuelPrice", "ok");
  revalidatePath("/fuel", "layout");
  return { ok: true, recomputed };
}

export async function deletePrice(id: string): Promise<Result> {
  const session = await requireFuelEdit();
  if (!isUuid(id)) return { ok: false, error: "notFound" };
  const supabase = await createClient();
  // Удалённую цену в журнал целиком: восстановить её можно только руками, и по одному id
  // непонятно, что именно потеряли.
  const { data, error } = await supabase.from("fuel_prices").delete()
    .eq("id", id).eq("organization_id", fuelOrgId(session)).select(PRICE_COLUMNS);
  if (error) {
    console.error("[fuel-prices] delete:", error.message);
    await trackAction(session, "deleteFuelPrice", errorResult(error.code));
    return { ok: false, error: "error" };
  }
  if (!data?.length) return { ok: false, error: "notFound" };

  await auditMoney(session, "fuel_price", id, "price_deleted", { deleted: data[0] });
  const deleted = data[0] as Record<string, unknown>;
  const recomputed = await recompute(session, halvesBetween(String(deleted.valid_from ?? ""), String(deleted.valid_to ?? "")));
  await trackAction(session, "deleteFuelPrice", "ok");
  revalidatePath("/fuel", "layout");
  return { ok: true, recomputed };
}

/**
 * Короткое имя станции (05.10). Имя составляется само при загрузке выписки или счёта
 * (station-name.ts), и человека больше не спрашивают — значит, поправить его надо уметь
 * потом. Пустое значение законно: на экранах тогда снова составленное имя (stationLabel).
 * Имя не деньги — в журнал денег не пишем, только в активность.
 *
 * Слитый дубль (231) не переименовывается — «не найдено»: в списках его нет, а имя дубля
 * нигде не показывается (заправки и цены живут на оставшейся станции).
 */
export async function renameStation(id: string, shortName: string): Promise<Result> {
  const session = await requireFuelEdit();
  if (!isUuid(id)) return { ok: false, error: "notFound" };
  const supabase = await createClient();
  // `.select("id")`: отказ RLS — ноль строк без ошибки, а не «сохранено».
  const { data, error } = await supabase.from("fuel_stations")
    .update({ short_name: cleanText(shortName, STATION_SHORT_MAX) })
    .eq("id", id).eq("organization_id", fuelOrgId(session)).is("merged_into", null).select("id");
  if (error) {
    console.error("[fuel-prices] station rename:", error.message);
    await trackAction(session, "renameFuelStation", errorResult(error.code));
    return { ok: false, error: "error" };
  }
  if (!data?.length) return { ok: false, error: "notFound" };
  await trackAction(session, "renameFuelStation", "ok");
  revalidatePath("/fuel", "layout");
  return { ok: true };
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
  // Строго больше нуля: нулевой итог не отличить от «счёт не внесён», а расхождение он
  // покажет размером во весь период (решение ревью 25). Брутто по желанию, но не ноль.
  const netTotal = parseInvoiceTotal(input.netTotal);
  if (netTotal === null) return { ok: false, error: "fuelInvoiceBadValue" };
  let grossTotal: number | null = null;
  if (input.grossTotal != null) {
    grossTotal = parseInvoiceTotal(input.grossTotal);
    if (grossTotal === null) return { ok: false, error: "fuelInvoiceBadValue" };
  }
  const supabase = await createClient();
  const fuelOrg = fuelOrgId(session);
  const provider = cleanProvider(input.provider);

  // Прежний итог — до записи: upsert перезапишет строку, а событие должно показать, с чего на что.
  // У fuel_invoices (151) нет колонки updated_by, поэтому автор первой записи сохраняется как есть:
  // кто поменял — видно по журналу, а не по строке.
  const { data: old, error: oldErr } = await supabase.from("fuel_invoices").select(INVOICE_COLUMNS)
    .eq("organization_id", fuelOrg).eq("provider", provider)
    .eq("period_from", input.periodFrom).eq("period_to", input.periodTo).maybeSingle();
  if (oldErr) {
    console.error("[fuel-prices] invoice before read:", oldErr.message);
    return { ok: false, error: "error" };
  }
  // Итог из ЗАГРУЖЕННОГО счёта руками не правится (ночной аудит 27.09): upsert оставлял
  // `source = 'invoice_pdf'` со старыми слагаемыми, и следующий пересчёт (второй счёт
  // периода, откат одного из двух) молча возвращал сумму документа — правка пропадала
  // без следа, а номера счетов «A, B» затирались введённым текстом.
  if ((old as { source?: string | null } | null)?.source === "invoice_pdf") {
    await trackAction(session, "saveFuelInvoice", errorResult("isDoc"));
    return { ok: false, error: "fuelInvoiceSaveIsDoc" };
  }

  const gate = await invoiceRefusal(session, input.periodFrom, input.periodTo);
  if (gate) return { ok: false, error: gate };

  const after = {
    period_from: input.periodFrom, period_to: input.periodTo,
    invoice_no: cleanText(input.invoiceNo, INVOICE_NO_MAX),
    net_total: netTotal, gross_total: grossTotal, note: cleanText(input.note, NOTE_MAX),
  };
  const { data, error } = await supabase.from("fuel_invoices").upsert({
    organization_id: fuelOrg, provider, ...after,
    created_by: (old?.created_by as string | null) ?? session.userId,
  }, { onConflict: "organization_id,provider,period_from,period_to" }).select("id");
  if (error) {
    console.error("[fuel-prices] invoice save:", error.message);
    await trackAction(session, "saveFuelInvoice", errorResult(error.code));
    return { ok: false, error: "error" };
  }
  if (!data?.length) return { ok: false, error: "error" };
  await auditMoney(session, "fuel_invoice", data[0].id as string, old ? "invoice_updated" : "invoice_created",
    { before: old, after: { provider, ...after } });
  await reopenAfterInvoiceEdit(session, "invoice_total_changed", input.periodFrom, input.periodTo, after.invoice_no);
  await trackAction(session, "saveFuelInvoice", "ok");
  revalidatePath("/fuel", "layout");
  return { ok: true };
}

/**
 * Убрать суммы счёта за период.
 *
 * Зачем отдельное действие: нетто у счёта строго больше нуля (иначе «ноль» не
 * отличить от «счёта нет»), поэтому стереть суммы через форму было НЕЧЕМ. Из-за
 * этого откат ошибочно загруженного файла оставлял период в вечном красном
 * расхождении: строк уже нет, а итог счёта остался и вычитается из пустоты
 * (прод, 22.09).
 *
 * Строки заправок не трогаем: это итог документа, а не сами заправки. Удаление
 * пишем в денежный журнал — по нему видно, кто и когда убрал итог.
 */
export async function clearInvoice(input: {
  provider: string;
  periodFrom: string;
  periodTo: string;
}): Promise<Result> {
  const session = await requireFuelEdit();
  if (!isIsoDate(input.periodFrom) || !isIsoDate(input.periodTo) || input.periodFrom > input.periodTo) {
    return { ok: false, error: "fuelPriceBadPeriod" };
  }
  const supabase = await createClient();
  const fuelOrg = fuelOrgId(session);
  const provider = cleanProvider(input.provider);

  const { data: old, error: oldErr } = await supabase.from("fuel_invoices").select(INVOICE_COLUMNS)
    .eq("organization_id", fuelOrg).eq("provider", provider)
    .eq("period_from", input.periodFrom).eq("period_to", input.periodTo).maybeSingle();
  if (oldErr) {
    console.error("[fuel-prices] invoice before clear:", oldErr.message);
    return { ok: false, error: "error" };
  }
  // Убирать нечего — это не ошибка: человек мог нажать дважды.
  if (!old) return { ok: true };

  // Итог, который принёс ЗАГРУЖЕННЫЙ счёт, этой кнопкой не убираем. У документа свой
  // откат (`delete_fuel_invoice`, 168): он уносит и строки заправок, и ссылку на файл, и
  // знает про своё окно. Здесь бы ушла только строка итога — файл остался бы в журнале,
  // его строки держали бы деньги документа, а сверка писала бы «счёта нет». Вернуть было
  // бы нечем: тот же PDF повторно не принимается ни по отпечатку, ни по номеру.
  if ((old as { source?: string }).source === "invoice_pdf") {
    return { ok: false, error: "fuelInvoiceClearIsDoc" };
  }

  const gate = await invoiceRefusal(session, input.periodFrom, input.periodTo);
  if (gate) return { ok: false, error: gate };

  // `.select()` обязателен: отказ политики — ноль строк без ошибки, и «убрано» без
  // проверки означало бы, что итог остался, а карточка обещала обратное.
  const { data, error } = await supabase.from("fuel_invoices").delete()
    .eq("organization_id", fuelOrg).eq("provider", provider)
    .eq("period_from", input.periodFrom).eq("period_to", input.periodTo)
    .select("id");
  if (error) {
    console.error("[fuel-prices] invoice clear:", error.message);
    await trackAction(session, "clearFuelInvoice", errorResult(error.code));
    return { ok: false, error: "error" };
  }
  if (!data?.length) return { ok: false, error: "errNoRightsHere" };

  await auditMoney(session, "fuel_invoice", data[0].id as string, "invoice_cleared", { before: old, after: null });
  await reopenAfterInvoiceEdit(session, "file_rolled_back", input.periodFrom, input.periodTo, (old as { invoice_no?: string | null }).invoice_no ?? null);
  await trackAction(session, "clearFuelInvoice", "ok");
  revalidatePath("/fuel", "layout");
  return { ok: true };
}
