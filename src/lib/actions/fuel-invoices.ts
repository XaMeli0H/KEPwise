// src/lib/actions/fuel-invoices.ts — счёт Hoyer (PDF): предпросмотр, загрузка, откат.
// Гард: модуль 'fuel', запись (canEditModule — права и биллинг вместе) в ТЕКУЩЕЙ локации.
// Второй слой — RLS 230: право «Топливо» хотя бы в одной локации компании.
// Топливо одно на фирму (230): счёт, его строки, итог и станции пишутся под голову компании
// (`fuelOrgId`), из какой бы локации ни грузили. Файл — в бакет imports по пути
// <голова>/fuel-statements/<id>.pdf (политики хранилища 230).
// Клиенту уходят только i18n-коды ошибок; сырой текст БД — в лог сервера.
//
// Чем счёт отличается от выписки (fuel-statements.ts), кроме формата:
//   • знакомая строка не пропускается, а ПОДТВЕРЖДАЕТСЯ — счёт дописывает ей свои
//     денежные колонки `doc_*`, не трогая `statement_id`: строка остаётся за выпиской,
//     иначе откат счёта унёс бы чужие строки, а вернуть их нечем;
//   • ноль новых строк — не ошибка: счёт это документ, а не источник строк
//     (переизданный счёт с теми же заправками всё равно получает номер и итог);
//   • половинчатый счёт не оставляем: любой сбой записи откатывается функцией
//     `delete_fuel_invoice` (168), а не delete'ом из кода.
"use server";

import { createHash } from "node:crypto";
import { revalidatePath } from "next/cache";
import { ActionError } from "@/lib/actions/action-error";
import { createClient } from "@/lib/supabase/server";
import { readAll } from "@/lib/supabase/paged";
import { canEditModule, getSessionContext, hasOrgContext, refuseEdit } from "@/lib/auth/session";
import { errorResult, trackAction } from "@/lib/activity/track-server";
import { recordAuditEvent } from "@/lib/audit/log";
import {
  CreditNoteError,
  InvoiceLayoutError,
  InvoiceVerifyError,
  NoTextLayerError,
  PdfUnreadableError,
  parseHoyerInvoicePdf,
  sourceKindOf,
  type ParsedInvoice,
  type VerifyIssue,
} from "@/lib/fuel-audit/providers";
import { existingInvoiceForPlan, planInvoice, type InvoicePlan } from "@/lib/fuel-audit/invoice-plan";
import type { PlanCard } from "@/lib/fuel-audit/import-plan";
import { localToUtcIso } from "@/lib/fuel-audit/normalize";
import { addDays, invoicePeriodFor } from "@/lib/fuel-audit/period";
import { fuelStatementArchivePath } from "@/lib/fuel-audit/archive-path";
import { MAX_STATEMENT_BYTES } from "@/lib/fuel-audit/zip-size";
import { recomputeTransactions } from "@/lib/fuel-audit/recompute-server";
import { loadCompanyCards } from "@/lib/fuel-audit/query";
import { shortNamesFor } from "@/lib/fuel-audit/station-name";
import { mergeAndMapStations } from "@/lib/fuel-audit/station-merge";
import { fuelOrgId } from "@/lib/fuel-audit/fuel-org";
import { fuelCompanyOrgIds } from "@/lib/fuel-audit/fuel-org-server";
import { isFuelStatementArchivePath } from "@/lib/fuel-audit/archive-path";
import { halvesBetween, recomputeFindingsQuietly, withNeighbourHalves } from "@/lib/fuel-audit/findings-server";
import type { SessionContext } from "@/types/database";

/** Строк в одной вставке заправок. */
const INSERT_CHUNK = 200;
/**
 * Подтверждений за раз. Деньги у каждой строки свои, одним UPDATE их не записать,
 * поэтому строки идут по одной — но волнами, иначе счёт на сотню строк это сотня
 * последовательных запросов к облаку.
 */
const CONFIRM_CHUNK = 20;
const PDF_TYPE = "application/pdf";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Отказ. `issues` — расхождения шлагбаума, `expected`/`got` — колонки шапки. */
/** `reviewed` — сколько разобранных находок держит счёт от отката (187). */
export type InvoiceFail = { ok: false; error: string; issues?: VerifyIssue[]; expected?: string[]; got?: string[]; reviewed?: number };

async function requireFuelEdit() {
  const session = await getSessionContext();
  if (!hasOrgContext(session)) throw new ActionError("Unauthorized");
  if (!canEditModule(session, "fuel")) throw refuseEdit(session);
  return session;
}

function isFail(v: object): v is InvoiceFail {
  return "ok" in v && v.ok === false;
}

type UploadedFile = { name: string; type: string; buffer: Buffer; sha: string };

/** Файл из формы. Размер — ДО разбора: PDF на 40 МБ не должен доходить до чтения текста. */
async function readFile(form: FormData): Promise<UploadedFile | InvoiceFail> {
  const file = form.get("file");
  if (!(file instanceof File)) return { ok: false, error: "fuelStatementNoFile" };
  if (file.size > MAX_STATEMENT_BYTES) return { ok: false, error: "fuelStatementTooBig" };
  if (file.size === 0) return { ok: false, error: "fuelStatementEmpty" };
  const buffer = Buffer.from(await file.arrayBuffer());
  return { name: file.name, type: file.type, buffer, sha: createHash("sha256").update(buffer).digest("hex") };
}

/**
 * Разбор счёта. Каждый отказ разбора — свой код: человеку нужно знать, скан ли
 * это, корректировка, чужая шапка или несошедшийся счёт. Общее «неверный формат»
 * заставляло бы его гадать.
 */
async function parse(buffer: Buffer): Promise<ParsedInvoice | InvoiceFail> {
  try {
    return await parseHoyerInvoicePdf(buffer);
  } catch (e) {
    if (e instanceof NoTextLayerError) return { ok: false, error: "fuelInvoiceNoTextLayer" };
    // Файл не открылся вовсе — это не «скан»: 23.09 такой отказ увёл разбор
    // настоящего счёта в сторону. Причина уже в логе (hoyer-invoice-text).
    if (e instanceof PdfUnreadableError) return { ok: false, error: "fuelInvoicePdfUnreadable" };
    if (e instanceof CreditNoteError) return { ok: false, error: "fuelInvoiceCreditNote" };
    if (e instanceof InvoiceLayoutError) return { ok: false, error: "fuelStatementFormat", expected: e.expected, got: e.got };
    // Расхождения уходят человеку целиком: он увидит уровень и место, а не «Ошибка».
    if (e instanceof InvoiceVerifyError) return { ok: false, error: "fuelInvoiceNotVerified", issues: e.issues };
    console.error("[fuel-invoices] parse failed:", e);
    return { ok: false, error: "fuelStatementFormat", expected: [], got: [] };
  }
}

/**
 * Тот же файл уже загружен (по отпечатку). `null` — прочитать не удалось. С 230 это и
 * проверка «загружен в другом депо»: счета всех локаций лежат в одной голове.
 */
async function alreadyLoaded(fuelOrg: string, sha: string): Promise<boolean | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("fuel_statements").select("id")
    .eq("organization_id", fuelOrg).eq("file_sha256", sha).limit(1);
  if (error) {
    console.error("[fuel-invoices] duplicate check:", error.message);
    return null;
  }
  return (data ?? []).length > 0;
}

/**
 * Тот же НОМЕР счёта уже загружен. Отдельная проверка, потому что переизданный
 * счёт — другой файл с тем же номером: отпечаток его не поймает, а частичный
 * уникальный индекс 168 поймает, но уже отказом на вставке.
 */
async function invoiceNoLoaded(fuelOrg: string, invoiceNo: string): Promise<boolean | null> {
  if (!invoiceNo) return false;
  const supabase = await createClient();
  const { data, error } = await supabase.from("fuel_statements").select("id")
    .eq("organization_id", fuelOrg).eq("invoice_no", invoiceNo).limit(1);
  if (error) {
    console.error("[fuel-invoices] invoice_no check:", error.message);
    return null;
  }
  return (data ?? []).length > 0;
}

async function buildPlan(fuelOrg: string, parsed: ParsedInvoice): Promise<InvoicePlan | null> {
  const supabase = await createClient();
  const provider = parsed.provider;
  // Половину месяца считаем здесь же, чем и planInvoice: по ней ищется уже
  // заведённый итог счёта (ручной ввод), а его надо прочитать ДО плана.
  const half = invoicePeriodFor(parsed.docPeriodFrom || parsed.invoiceDate);
  // Знакомые ключи ищем только в днях документа: occurred_local — текст «YYYY-MM-DDTHH:MM»,
  // строковое сравнение совпадает с хронологией.
  const days = parsed.rows.map((r) => r.occurredLocal.slice(0, 10)).sort();
  const [keys, cards, stations, invoice] = await Promise.all([
    days.length
      ? readAll<{ tx_key: string }>((from, to) => supabase.from("fuel_transactions").select("tx_key")
          .eq("organization_id", fuelOrg).eq("provider", provider)
          .gte("occurred_local", days[0]).lt("occurred_local", `${addDays(days[days.length - 1], 1)}T00:00`)
          .order("id").range(from, to))
      : Promise.resolve({ data: [] as { tx_key: string }[], error: null }),
    // Карты ВСЕЙ компании (201), как у выписки и резолвера: карта могла переехать в депо, и
    // предпросмотр называл её «неизвестной», а после загрузки те же строки привязывались.
    loadCompanyCards(fuelOrg).then(
      (data): { data: PlanCard[]; error: null } => ({ data, error: null }),
      (e: unknown) => ({ data: [] as PlanCard[], error: { message: e instanceof Error ? e.message : String(e) } }),
    ),
    // Знакомые названия — вместе с псевдонимами слитых дублей (231).
    readAll<{ name_raw: string }>((from, to) => supabase.from("fuel_stations").select("name_raw")
      .eq("organization_id", fuelOrg).eq("provider", provider).order("id").range(from, to)),
    // `source` и номер нужны, чтобы отличить ДОБАВЛЕНИЕ второго счёта за тот же
    // период (176) от перезаписи ручного итога — предупреждения у них разные.
    supabase.from("fuel_invoices").select("net_total, gross_total, source, invoice_no")
      .eq("organization_id", fuelOrg).eq("provider", provider)
      .eq("period_from", half.from).eq("period_to", half.to).maybeSingle(),
  ]);
  const failed = keys.error ?? cards.error ?? stations.error ?? invoice.error;
  // Неполные ключи = знакомые строки показались бы новыми, и расход задвоился бы.
  if (failed) {
    console.error("[fuel-invoices] plan read:", failed.message);
    return null;
  }
  // Все четыре поля: без `source` и номера второй счёт за ту же половину (176) читался
  // как перезапись, а не как новое слагаемое (ночной аудит 27.09).
  const existing = existingInvoiceForPlan(invoice.data);
  return planInvoice(
    parsed,
    new Set(keys.data.map((k) => k.tx_key)),
    cards.data,
    new Set(stations.data.map((s) => s.name_raw)),
    // Пересечение меряем строками, а не выписками: важно именно то, что в этих
    // днях уже есть заправки, которых счёт не узнал.
    { hasStatementInPeriod: keys.data.length > 0 },
    existing,
  );
}

/** Откат всего счёта: строки, подтверждения, итог и сама запись — функцией 168. */
async function rollback(statementId: string): Promise<boolean> {
  const supabase = await createClient();
  const { error } = await supabase.rpc("delete_fuel_invoice", { p_statement: statementId });
  if (error) {
    console.error("[fuel-invoices] rollback failed:", statementId, error.message);
    return false;
  }
  return true;
}

/** Событие в журнал денег: итог счёта влияет на сверку, «кто и что загрузил» должно остаться. */
async function auditInvoice(session: SessionContext, entityId: string, action: string, payload: Record<string, unknown>): Promise<void> {
  try {
    await recordAuditEvent({
      organizationId: session.organization!.id, actorId: session.userId,
      entityType: "fuel_invoice", entityId, action, payload,
    });
  } catch (e) {
    console.error(`[fuel-invoices] audit ${action} failed:`, entityId, e);
  }
}

// Без отпечатка файла и без самих строк: экрану нужны счётчики и предупреждения,
// а содержимое чужого счёта в payload страницы — лишний след.
/** `stationNames` — короткие имена новых станций, как их заведёт загрузка (station-name.ts). */
export type PreviewInvoicePlan = Omit<InvoicePlan, "newRows" | "confirmRows"> & {
  rowsNew: number; rowsConfirm: number; stationNames: Record<string, string>;
};

export async function previewInvoice(form: FormData): Promise<{ ok: true; plan: PreviewInvoicePlan } | InvoiceFail> {
  const session = await requireFuelEdit();
  const fuelOrg = fuelOrgId(session);
  const file = await readFile(form);
  if (isFail(file)) return file;
  // Не PDF — отказ до всякого разбора: xlsx грузят другой кнопкой.
  if (sourceKindOf(file.name, file.type) !== "invoice_pdf") return { ok: false, error: "fuelStatementFormat", expected: ["pdf"], got: [] };

  const dup = await alreadyLoaded(fuelOrg, file.sha);
  if (dup === null) return { ok: false, error: "error" };
  if (dup) return { ok: false, error: "fuelStatementAlreadyLoaded" };

  const parsed = await parse(file.buffer);
  if (isFail(parsed)) return parsed;
  if (parsed.rows.length === 0) return { ok: false, error: "fuelStatementEmpty" };

  const byNo = await invoiceNoLoaded(fuelOrg, parsed.invoiceNo);
  if (byNo === null) return { ok: false, error: "error" };
  if (byNo) return { ok: false, error: "fuelStatementAlreadyLoaded" };

  const full = await buildPlan(fuelOrg, parsed);
  if (!full) return { ok: false, error: "error" };
  const { newRows, confirmRows, ...plan } = full;
  const stationNames = shortNamesFor(plan.newStations, session.organization.site_city);
  return { ok: true, plan: { ...plan, rowsNew: newRows.length, rowsConfirm: confirmRows.length, stationNames } };
}

export type InvoiceImportResult =
  | {
      ok: true;
      statementId: string;
      invoiceNo: string;
      rowsNew: number;
      rowsConfirmed: number;
      archived: boolean;
      recomputed: boolean;
    }
  | InvoiceFail;

export async function importInvoice(
  form: FormData,
  confirmOverlap: boolean,
): Promise<InvoiceImportResult> {
  const session = await requireFuelEdit();
  const fuelOrg = fuelOrgId(session);
  const tz = session.organization.timezone;
  const file = await readFile(form);
  if (isFail(file)) return file;
  if (sourceKindOf(file.name, file.type) !== "invoice_pdf") return { ok: false, error: "fuelStatementFormat", expected: ["pdf"], got: [] };

  const dup = await alreadyLoaded(fuelOrg, file.sha);
  if (dup === null) return { ok: false, error: "error" };
  if (dup) return { ok: false, error: "fuelStatementAlreadyLoaded" };

  const parsed = await parse(file.buffer);
  if (isFail(parsed)) return parsed;
  if (parsed.rows.length === 0) return { ok: false, error: "fuelStatementEmpty" };

  const byNo = await invoiceNoLoaded(fuelOrg, parsed.invoiceNo);
  if (byNo === null) return { ok: false, error: "error" };
  if (byNo) return { ok: false, error: "fuelStatementAlreadyLoaded" };

  const plan = await buildPlan(fuelOrg, parsed);
  if (!plan) return { ok: false, error: "error" };
  // ── Две остановки ДО единой записи. Обе про молчаливую порчу данных, поэтому
  // спрашиваем человека, а не решаем за него.
  // Пересечение без единого совпадения: если время в счёте и в выписке печатается
  // по-разному, каждая заправка задвоится, и расход вырастет вдвое незаметно.
  if (plan.overlapWarning && !confirmOverlap) return { ok: false, error: "fuelInvoiceOverlapConfirm" };
  // За период уже стоит другой итог (его завели руками) — перезаписать молча нельзя.
  if (plan.invoiceConflict && !confirmOverlap) return { ok: false, error: "fuelInvoiceTotalsConflict" };
  // «Ноль новых строк» для счёта — норма: он заводится ради номера и итога.

  const supabase = await createClient();

  // ── Станции. Имя из счёта — своё («Berlin, Barnackufer 25 (AP)»): адреса и PLZ там
  // нет, разбор строки выписки к нему не применяется (решение владельца 21.09).
  // Короткое имя составляется само (05.10), правится потом в «Договорных ценах».
  if (plan.newStations.length) {
    const names = shortNamesFor(plan.newStations, session.organization.site_city);
    const stationRows = plan.newStations.map((raw) => ({
      organization_id: fuelOrg, provider: parsed.provider, name_raw: raw, short_name: names[raw] ?? "",
    }));
    // Однородные строки — пакетная вставка безопасна. Параллельная загрузка могла
    // завести ту же станцию: дубль пропускаем, id читаем ниже.
    const { error } = await supabase.from("fuel_stations")
      .upsert(stationRows, { onConflict: "organization_id,provider,name_raw", ignoreDuplicates: true });
    if (error) {
      console.error("[fuel-invoices] stations insert:", error.message);
      await trackAction(session, "importFuelInvoice", errorResult(error.code));
      return { ok: false, error: "error" };
    }
  }
  // Новые станции счёта («Wildau», «Großbeeren» — только город) — сразу через правило
  // «одна АЗС — одна станция» (231): они сливаются с известной станцией выписки этого
  // города, и строки счёта ложатся туда же. Карта названий — после слияния.
  const stationsRead = await mergeAndMapStations(supabase, fuelOrg, parsed.provider, {
    merge: plan.newStations.length > 0, where: "fuel-invoices",
  });
  if (stationsRead.error) {
    console.error("[fuel-invoices] stations read:", stationsRead.error.message);
    return { ok: false, error: "error" };
  }
  const stationIds = stationsRead.map;
  if (plan.newRows.some((r) => !stationIds.has(r.stationRaw))) {
    console.error("[fuel-invoices] station missing after insert (RLS?)");
    return { ok: false, error: "error" };
  }

  // ── Сам счёт. Период строки — КАЛЕНДАРНАЯ половина (на ней стоят находки и
  // итоги), даты документа лежат рядом справочно.
  const { data: st, error: stErr } = await supabase.from("fuel_statements").insert({
    organization_id: fuelOrg, provider: parsed.provider, file_name: file.name.slice(0, 120), file_sha256: file.sha,
    period_from: plan.periodFrom, period_to: plan.periodTo,
    rows_total: plan.rowsTotal, rows_new: plan.newRows.length, rows_known: plan.confirmRows.length,
    uploaded_by: session.userId,
    source_kind: "invoice_pdf", invoice_no: plan.invoiceNo, invoice_date: plan.invoiceDate,
    doc_period_from: plan.docPeriodFrom, doc_period_to: plan.docPeriodTo,
  }).select("id").single();
  if (stErr || !st) {
    await trackAction(session, "importFuelInvoice", errorResult(stErr?.code));
    // 23505 — либо тот же файл, либо тот же НОМЕР счёта (частичный индекс 168).
    if (stErr?.code === "23505") return { ok: false, error: "fuelStatementAlreadyLoaded" };
    console.error("[fuel-invoices] statement insert:", stErr?.message);
    return { ok: false, error: "error" };
  }
  const statementId = st.id as string;

  // ── Новые строки. Деньги идут строками ровно как их напечатал счёт: Number()
  // по дороге потерял бы четвёртый знак цены и округлил бы центы.
  const rows = plan.newRows.map((r) => ({
    organization_id: fuelOrg, statement_id: statementId, provider: parsed.provider,
    card_number_raw: r.cardNumber, card_label_raw: r.cardLabel,
    occurred_local: r.occurredLocal, occurred_at: localToUtcIso(r.occurredLocal, tz),
    liters: r.liters, product: r.product, product_raw: r.productRaw,
    // pump_amount_gross не пишем вовсе: цены на колонке в счёте нет, и ноль
    // вместо «нет значения» врал бы в сверке (168 сделал колонку nullable).
    station_id: stationIds.get(r.stationRaw)!,
    doc_statement_id: statementId, doc_net_price: r.docNetPrice, doc_net_amount: r.docNetAmount,
    doc_gross_amount: r.docGrossAmount, doc_vat_rate: r.docVatRate,
  }));
  const insertedIds: string[] = [];
  for (let i = 0; i < rows.length; i += INSERT_CHUNK) {
    const part = rows.slice(i, i + INSERT_CHUNK);
    const { data, error } = await supabase.from("fuel_transactions").insert(part).select("id");
    if (error || (data ?? []).length !== part.length) {
      console.error("[fuel-invoices] transactions insert:", error?.message ?? `inserted ${(data ?? []).length} of ${part.length}`);
      const rolledBack = await rollback(statementId);
      await trackAction(session, "importFuelInvoice", errorResult(rolledBack ? error?.code : "rollbackFailed"));
      if (!rolledBack) return { ok: false, error: "fuelStatementRollbackFailed" };
      // 23505 — те же заправки только что принесла параллельная загрузка; откат
      // прошёл, и повтор увидит их знакомыми.
      if (error?.code === "23505") return { ok: false, error: "fuelStatementConflictRetry" };
      return { ok: false, error: "error" };
    }
    insertedIds.push(...(data ?? []).map((d) => d.id as string));
  }

  // ── Подтверждение знакомых строк. `statement_id` НЕ трогаем: строка остаётся
  // за своей выпиской, счёт только дописывает ей деньги документа (write-once, 168).
  let confirmed = 0;
  const confirmedIds: string[] = [];
  let confirmError: { code?: string; message: string } | null = null;
  for (let i = 0; i < plan.confirmRows.length && !confirmError; i += CONFIRM_CHUNK) {
    const part = plan.confirmRows.slice(i, i + CONFIRM_CHUNK);
    const results = await Promise.all(part.map(({ txKey, row }) => supabase.from("fuel_transactions").update({
      doc_statement_id: statementId, doc_net_price: row.docNetPrice, doc_net_amount: row.docNetAmount,
      doc_gross_amount: row.docGrossAmount, doc_vat_rate: row.docVatRate,
    }).eq("organization_id", fuelOrg).eq("tx_key", txKey).select("id")));
    for (const { data, error } of results) {
      if (error) confirmError = confirmError ?? { code: error.code, message: error.message };
      else {
        confirmed += (data ?? []).length;
        confirmedIds.push(...(data ?? []).map((d) => d.id as string));
      }
    }
  }
  // Сверяем число изменённых строк с планом: молчаливый ноль здесь значит, что
  // строку успели убрать или переписать, и счёт лёг бы наполовину.
  if (confirmError || confirmed !== plan.confirmRows.length) {
    console.error("[fuel-invoices] confirm rows:", confirmError?.message ?? `updated ${confirmed} of ${plan.confirmRows.length}`);
    const rolledBack = await rollback(statementId);
    await trackAction(session, "importFuelInvoice", errorResult(rolledBack ? confirmError?.code ?? "confirmMismatch" : "rollbackFailed"));
    if (!rolledBack) return { ok: false, error: "fuelStatementRollbackFailed" };
    // Строку уже подтвердил другой счёт — страж 168 не даёт переписать деньги
    // документа. Человеку надо откатить прежний счёт, а не грузить этот повторно.
    if (confirmError?.code === "42501") return { ok: false, error: "fuelInvoiceRowsConfirmed" };
    return { ok: false, error: "fuelStatementConflictRetry" };
  }

  // ── Итог счёта. Ручной итог за тот же период перезаписывается (ключ
  // organization_id+provider+period_from+period_to из 151) — на это человек
  // согласился выше, иначе сюда бы не дошли. Заметку бухгалтера и автора
  // первой записи база не трогает.
  // 176: за половину месяца приходит и ДВА счёта — итог периода есть сумма
  // слагаемых, по одному на документ. 187: итог, слагаемое и пересчёт пишет
  // ОДНА функция базы (`apply_fuel_invoice_totals`) в одной транзакции.
  // Прямой записи в слагаемые у пользователя больше нет: иначе «документные»
  // суммы можно было переписать мимо журнала, а сбой между двумя запросами
  // откатом уносил итог вместе со слагаемым первого счёта периода.
  // Реквизиты (период, провайдер, номер) база берёт из строки счёта сама.
  const liters = Object.fromEntries(Object.entries(plan.litersByProduct).map(([p, v]) => [p, Number(v)]));
  const totals = {
    provider: parsed.provider, period_from: plan.periodFrom, period_to: plan.periodTo,
    invoice_no: plan.invoiceNo, net_total: plan.totals.net, gross_total: plan.totals.gross,
    fee_total: plan.feeTotal, liters_by_product: liters,
  };
  const { data: invoiceIdRaw, error: applyErr } = await supabase.rpc("apply_fuel_invoice_totals", {
    p_statement: statementId,
    p_net: plan.totals.net,
    p_gross: plan.totals.gross,
    p_fee: plan.feeTotal,
    // Литры — не деньги: в jsonb кладём числами, как объявлено типом FuelInvoice.
    p_liters: liters,
  });
  if (applyErr || typeof invoiceIdRaw !== "string") {
    console.error("[fuel-invoices] totals apply:", applyErr?.message ?? "no id");
    const rolledBack = await rollback(statementId);
    await trackAction(session, "importFuelInvoice", errorResult(rolledBack ? applyErr?.code ?? "applyNoId" : "rollbackFailed"));
    return { ok: false, error: rolledBack ? "error" : "fuelStatementRollbackFailed" };
  }
  const invoiceId = invoiceIdRaw;
  // Оговорки шлагбаума — в журнал: счёт загружен, хотя не всё сошлось с его
  // печатными итогами, и через год бухгалтер должен видеть, что именно.
  const checkNotes = plan.checkNotes.map(({ level, code, where, expected, got }) => ({ level, code, where, expected, got }));
  await auditInvoice(session, invoiceId, "invoice_imported", { statementId, ...totals, checkNotes });

  // ── Архив исходника. Провал не откатывает загрузку: archive_path остаётся пустым.
  // Счёт — бухгалтерский документ, чистка 90 дней на него не распространяется.
  const path = fuelStatementArchivePath(fuelOrg, statementId, "invoice_pdf");
  let archived = false;
  const { error: upErr } = await supabase.storage.from("imports").upload(path, file.buffer, { contentType: PDF_TYPE, upsert: false });
  if (upErr) {
    console.error("[fuel-invoices] archive upload:", upErr.message);
  } else {
    const { data: marked, error: markErr } = await supabase.from("fuel_statements").update({ archive_path: path })
      .eq("id", statementId).eq("organization_id", fuelOrg).select("id");
    if (!markErr && (marked ?? []).length === 1) {
      archived = true;
    } else {
      // Файл без ссылки из счёта не найдёт ни откат, ни человек — убираем сразу.
      console.error("[fuel-invoices] archive mark:", markErr?.message ?? "0 rows");
      const { error: rmErr } = await supabase.storage.from("imports").remove([path]);
      if (rmErr) console.error("[fuel-invoices] orphan archive left:", path, rmErr.message);
    }
  }

  // ── Привязка строк счёта к машинам. Строки уже в базе: провал пересчёта не
  // отменяет загрузку: экран покажет предупреждение с «Повторить» (`recomputeAuditNow`).
  // Подтверждённые строки выписки —
  // тоже: правило поиска карты могло поменяться после их загрузки (второе значение
  // документа, 07.10), а счёт — естественный момент взглянуть на период ещё раз.
  let recomputed = false;
  try {
    const { failed } = await recomputeTransactions(session.organization.id, tz, { ids: [...insertedIds, ...confirmedIds] });
    recomputed = failed === 0;
  } catch (e) {
    console.error("[fuel-invoices] recompute after import:", e);
  }
  // Находки — после привязки и по половинам, которых коснулся счёт: документ мог
  // задеть и соседнюю половину, если его период шире календарной.
  // Период счёта для пересчёта и для причины — один: объединение периода документа и половины,
  // в которую счёт записан.
  const spanFrom = plan.docPeriodFrom && plan.docPeriodFrom < plan.periodFrom ? plan.docPeriodFrom : plan.periodFrom;
  const spanTo = plan.docPeriodTo && plan.docPeriodTo > plan.periodTo ? plan.docPeriodTo : plan.periodTo;
  await recomputeFindingsQuietly(fuelOrg, tz, "fuel-invoices: import", {
    // С соседними половинами: интервал одометра через 15-е делит литры на обе (27.09).
    halves: withNeighbourHalves(halvesBetween(spanFrom, spanTo)),
    // Закрытому месяцу счёта — причина «новый счёт» с номером; соседним половинам она не ставится (§ 3.7).
    reopenHint: { code: "new_invoice", docFrom: spanFrom, docTo: spanTo, docNo: plan.invoiceNo || undefined },
  });

  await trackAction(session, "importFuelInvoice", "ok");
  revalidatePath("/fuel", "layout");
  return {
    ok: true, statementId, invoiceNo: plan.invoiceNo,
    rowsNew: insertedIds.length, rowsConfirmed: confirmed, archived, recomputed,
  };
}

/**
 * Откат счёта. Удаляет только СВОИ строки и снимает подтверждение с чужих —
 * всё внутри функции 168, потому что обнулить `doc_*` из кода страж не даст.
 */
export async function rollbackInvoice(statementId: string): Promise<{ ok: true; deleted: number } | InvoiceFail> {
  const session = await requireFuelEdit();
  const fuelOrg = fuelOrgId(session);
  if (typeof statementId !== "string" || !UUID_RE.test(statementId)) return { ok: false, error: "notFound" };
  const supabase = await createClient();
  const { data: st, error: readErr } = await supabase.from("fuel_statements")
    .select("id, archive_path, source_kind, invoice_no, period_from, period_to, doc_period_from, doc_period_to")
    .eq("id", statementId).eq("organization_id", fuelOrg).maybeSingle();
  if (readErr) {
    console.error("[fuel-invoices] rollback read:", readErr.message);
    return { ok: false, error: "error" };
  }
  if (!st) return { ok: false, error: "notFound" };
  if (st.source_kind !== "invoice_pdf") return { ok: false, error: "fuelInvoiceNotInvoice" };

  const { data, error } = await supabase.rpc("delete_fuel_invoice", { p_statement: statementId });
  if (error) {
    await trackAction(session, "deleteFuelInvoice", errorResult(error.code));
    // Коды функции 168 переводим в читаемые причины; сырой текст — только в лог.
    if (error.message.includes("statement_too_old")) return { ok: false, error: "fuelInvoiceTooOld" };
    if (error.message.includes("not_an_invoice")) return { ok: false, error: "fuelInvoiceNotInvoice" };
    if (error.message.includes("statement_not_found")) return { ok: false, error: "notFound" };
    // 187: строки, которые привёз счёт, держат разобранные находки — как у выписки
    // (158). Число — человеку: оно говорит, сколько разбора он потеряет.
    const reviewed = /statement_has_reviewed_findings:(\d+)/.exec(error.message);
    if (reviewed) return { ok: false, error: "fuelInvoiceHasFindings", reviewed: Number(reviewed[1]) };
    if (error.code === "42501") return { ok: false, error: "forbidden" };
    console.error("[fuel-invoices] rollback:", error.message);
    return { ok: false, error: "error" };
  }

  // Счёта больше нет — исходник без ссылки политика 230 разрешает удалить.
  // Путь строим из id прочитанной строки, а не из аргумента: uuid в верхнем
  // регистре прошёл бы выборку, но не сравнение строк, и файл остался бы в бакете.
  // Папка — любая локация своей компании: файл счёта, загруженного в депо до 230, остался там.
  const archivePath = st.archive_path as string | null;
  const pathOk = archivePath
    ? isFuelStatementArchivePath(archivePath, st.id as string, "invoice_pdf", await fuelCompanyOrgIds(fuelOrg).catch(() => [fuelOrg]))
    : false;
  if (archivePath && !pathOk) {
    console.error("[fuel-invoices] unexpected archive_path, file not removed:", statementId);
  } else if (archivePath) {
    const { data: removed, error: rmErr } = await supabase.storage.from("imports").remove([archivePath]);
    if (rmErr || (removed ?? []).length === 0) {
      console.error("[fuel-invoices] archive remove:", archivePath, rmErr?.message ?? "0 objects");
    }
  }

  await auditInvoice(session, statementId, "invoice_rolled_back", {
    invoiceNo: st.invoice_no, periodFrom: st.period_from, periodTo: st.period_to, deleted: data as number,
  });
  // Строк счёта больше нет, а у строк выписки пропали деньги документа: сверка
  // периода считается заново по всем половинам, которых счёт касался — и своей
  // календарной, и той, куда уехал период документа.
  const from = String(st.period_from ?? "");
  const to = String(st.period_to ?? "");
  const docFrom = String(st.doc_period_from ?? from);
  const docTo = String(st.doc_period_to ?? to);
  const spanFrom = docFrom < from ? docFrom : from;
  const spanTo = docTo > to ? docTo : to;
  await recomputeFindingsQuietly(fuelOrg, session.organization.timezone, "fuel-invoices: rollback", {
    halves: withNeighbourHalves(halvesBetween(spanFrom, spanTo)),
    // Причина — тому же периоду, что и пересчёт: и половине записи, и периоду документа.
    reopenHint: { code: "file_rolled_back", docFrom: spanFrom, docTo: spanTo, docNo: (st.invoice_no as string | null) || undefined },
  });
  await trackAction(session, "deleteFuelInvoice", "ok");
  revalidatePath("/fuel", "layout");
  return { ok: true, deleted: data as number };
}
