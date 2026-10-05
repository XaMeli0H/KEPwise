// src/lib/actions/fuel-statements.ts — выписка провайдера: предпросмотр, загрузка, откат, пересчёт.
// Гард: модуль 'fuel', запись (canEditModule — права и биллинг вместе). Второй слой — RLS 151.
// Файл — в бакет imports по пути <org>/fuel-statements/<id>.xlsx (политики хранилища 151).
// Клиенту уходят только i18n-коды ошибок; сырой текст БД — в лог сервера.
"use server";

import { createHash } from "node:crypto";
import { revalidatePath } from "next/cache";
import { ActionError } from "@/lib/actions/action-error";
import { createClient } from "@/lib/supabase/server";
import { readAll } from "@/lib/supabase/paged";
import { canEditModule, getSessionContext, hasOrgContext } from "@/lib/auth/session";
import { errorResult, trackAction } from "@/lib/activity/track-server";
import { parseStatement, splitStation, StatementFormatError, STATEMENT_PROVIDERS, type ParsedStatement, type StatementProvider } from "@/lib/fuel-audit/providers";
import { planImport, type ImportPlan, type PlanCard } from "@/lib/fuel-audit/import-plan";
import { localToUtcIso } from "@/lib/fuel-audit/normalize";
import { addDays } from "@/lib/fuel-audit/period";
import { fuelStatementArchivePath } from "@/lib/fuel-audit/archive-path";
import { MAX_STATEMENT_BYTES, MAX_UNCOMPRESSED_BYTES, zipUncompressedSize } from "@/lib/fuel-audit/zip-size";
import { recomputeTransactions } from "@/lib/fuel-audit/recompute-server";
import { loadCompanyCards } from "@/lib/fuel-audit/query";
import { shortNamesFor } from "@/lib/fuel-audit/station-name";
import { companyDuplicate } from "@/lib/fuel-audit/company-check";
import { txKey } from "@/lib/fuel-audit/normalize";
import { halvesBetween, recomputeFindingsQuietly, withNeighbourHalves } from "@/lib/fuel-audit/findings-server";

/** Строк в одной вставке заправок. */
const INSERT_CHUNK = 200;
const XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** `location` — локация компании, где эта выписка уже лежит (fuelStatementInOtherLocation). */
type Fail = { ok: false; error: string; location?: string };
type FormatFail = Fail & { expected?: string[]; got?: string[] };

async function requireFuelEdit() {
  const session = await getSessionContext();
  if (!hasOrgContext(session)) throw new ActionError("Unauthorized");
  if (!canEditModule(session, "fuel")) throw new ActionError("Forbidden");
  return session;
}

function providerOf(form: FormData): StatementProvider | null {
  const p = String(form.get("provider") ?? "hoyer");
  return (STATEMENT_PROVIDERS as readonly string[]).includes(p) ? (p as StatementProvider) : null;
}

async function readFile(form: FormData): Promise<{ name: string; buffer: Buffer; sha: string } | Fail> {
  const file = form.get("file");
  if (!(file instanceof File)) return { ok: false, error: "fuelStatementNoFile" };
  if (file.size > MAX_STATEMENT_BYTES) return { ok: false, error: "fuelStatementTooBig" };
  if (file.size === 0) return { ok: false, error: "fuelStatementEmpty" };
  const buffer = Buffer.from(await file.arrayBuffer());
  return { name: file.name, buffer, sha: createHash("sha256").update(buffer).digest("hex") };
}

/** Разбор файла. Не xlsx вовсе (битый архив) — тоже «неверный формат», но без списка колонок. */
async function parse(provider: StatementProvider, buffer: Buffer): Promise<ParsedStatement | FormatFail> {
  // Zip-бомба: распакованный размер проверяем до ExcelJS, который держит всё в памяти.
  const unpacked = zipUncompressedSize(buffer);
  if (unpacked === null) return { ok: false, error: "fuelStatementFormat", expected: [], got: [] };
  if (unpacked > MAX_UNCOMPRESSED_BYTES) return { ok: false, error: "fuelStatementTooBig" };
  try {
    return await parseStatement(provider, buffer);
  } catch (e) {
    if (e instanceof StatementFormatError) return { ok: false, error: "fuelStatementFormat", expected: e.expected, got: e.got };
    console.error("[fuel-statements] parse failed:", e);
    return { ok: false, error: "fuelStatementFormat", expected: [], got: [] };
  }
}

function isFail(v: object): v is Fail {
  return "ok" in v && v.ok === false;
}

async function alreadyLoaded(orgId: string, sha: string): Promise<boolean | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("fuel_statements").select("id")
    .eq("organization_id", orgId).eq("file_sha256", sha).limit(1);
  if (error) {
    console.error("[fuel-statements] duplicate check:", error.message);
    return null;
  }
  return (data ?? []).length > 0;
}

/**
 * Та же выписка (файл или её строки) уже загружена в ДРУГОЙ локации компании (201, решение
 * владельца 28.09: выписку получает фирма). Своя локация ловится отпечатком и tx_key как
 * раньше; соседнюю отсюда по RLS не видно — спрашиваем функцией компании. Совпадение —
 * отказ с именем локации: выписку фирмы грузят в одном месте, иначе заправки и лимит карт
 * задваиваются.
 */
async function companyGuard(orgId: string, sha: string, parsed: ParsedStatement): Promise<Fail | null> {
  const found = await companyDuplicate(orgId, {
    sha,
    keys: parsed.rows.map((r) => txKey(parsed.provider, r.cardNumber, r.occurredLocal, r.liters)),
  });
  if (found === undefined) return { ok: false, error: "error" };
  return found ? { ok: false, error: found.error, location: found.location } : null;
}

async function buildPlan(orgId: string, parsed: ParsedStatement): Promise<ImportPlan | null> {
  const supabase = await createClient();
  const provider = parsed.provider;
  // Знакомые ключи ищем только в периоде файла: occurred_local — текст «YYYY-MM-DDTHH:MM»,
  // строковое сравнение совпадает с хронологией. Воид-строки тоже знакомые — ключ уникален.
  const days = parsed.rows.map((r) => r.occurredLocal.slice(0, 10)).sort();
  const [keys, cards, stations] = await Promise.all([
    days.length
      ? readAll<{ tx_key: string }>((from, to) => supabase.from("fuel_transactions").select("tx_key")
          .eq("organization_id", orgId).eq("provider", provider)
          // Полуоткрытая граница, как в query.ts: с точностью до минуты разницы нет, но
          // сравнение не зависит от точности колонки — знакомая строка в последнюю минуту
          // суток не покажется новой, если секунды в occurred_local когда-нибудь появятся.
          .gte("occurred_local", days[0]).lt("occurred_local", `${addDays(days[days.length - 1], 1)}T00:00`)
          .order("id").range(from, to))
      : Promise.resolve({ data: [] as { tx_key: string }[], error: null }),
    // Карты ВСЕЙ компании (201): выписка фирмы, а карта могла переехать в другое депо (198).
    // Тот же источник, что у резолвера, — иначе предпросмотр и привязка разошлись бы.
    loadCompanyCards(orgId).then(
      (data): { data: PlanCard[]; error: null } => ({ data, error: null }),
      (e: unknown) => ({ data: [] as PlanCard[], error: { message: e instanceof Error ? e.message : String(e) } }),
    ),
    readAll<{ name_raw: string }>((from, to) => supabase.from("fuel_stations").select("name_raw")
      .eq("organization_id", orgId).eq("provider", provider).order("id").range(from, to)),
  ]);
  const failed = keys.error ?? cards.error ?? stations.error;
  // Неполные ключи = знакомые строки показались бы новыми; лучше отказать.
  if (failed) {
    console.error("[fuel-statements] plan read:", failed.message);
    return null;
  }
  return planImport(parsed, new Set(keys.data.map((k) => k.tx_key)), cards.data, new Set(stations.data.map((s) => s.name_raw)));
}

// Без fileSha256: отпечаток файла клиенту не нужен (загрузку он повторяет тем же файлом),
// а в payload страницы это лишний след содержимого чужой выписки.
/** `stationNames` — короткие имена новых станций, как их заведёт загрузка (station-name.ts). */
export type PreviewPlan = Omit<ImportPlan, "newRows"> & { rowsNew: number; stationNames: Record<string, string> };

export async function previewStatement(
  form: FormData,
): Promise<{ ok: true; plan: PreviewPlan } | FormatFail> {
  const session = await requireFuelEdit();
  const orgId = session.organization.id;
  const provider = providerOf(form);
  if (!provider) return { ok: false, error: "fuelStatementProviderUnknown" };
  const file = await readFile(form);
  if (isFail(file)) return file;

  const dup = await alreadyLoaded(orgId, file.sha);
  if (dup === null) return { ok: false, error: "error" };
  if (dup) return { ok: false, error: "fuelStatementAlreadyLoaded" };

  const parsed = await parse(provider, file.buffer);
  if (isFail(parsed)) return parsed;
  if (parsed.rows.length === 0) return { ok: false, error: "fuelStatementEmpty" };
  const elsewhere = await companyGuard(orgId, file.sha, parsed);
  if (elsewhere) return elsewhere;

  const full = await buildPlan(orgId, parsed);
  if (!full) return { ok: false, error: "error" };
  const { newRows, ...plan } = full;
  const stationNames = shortNamesFor(plan.newStations, session.organization.site_city);
  return { ok: true, plan: { ...plan, rowsNew: newRows.length, stationNames } };
}

export type ImportResult =
  | { ok: true; statementId: string; rowsNew: number; rowsKnown: number; archived: boolean; recomputed: boolean }
  | Fail;

export async function importStatement(
  form: FormData,
): Promise<ImportResult> {
  const session = await requireFuelEdit();
  const orgId = session.organization.id;
  const tz = session.organization.timezone;
  const provider = providerOf(form);
  if (!provider) return { ok: false, error: "fuelStatementProviderUnknown" };
  const file = await readFile(form);
  if (isFail(file)) return file;

  const dup = await alreadyLoaded(orgId, file.sha);
  if (dup === null) return { ok: false, error: "error" };
  if (dup) return { ok: false, error: "fuelStatementAlreadyLoaded" };

  const parsed = await parse(provider, file.buffer);
  if (isFail(parsed)) return { ok: false, error: parsed.error };
  if (parsed.rows.length === 0) return { ok: false, error: "fuelStatementEmpty" };
  const elsewhere = await companyGuard(orgId, file.sha, parsed);
  if (elsewhere) return elsewhere;

  const plan = await buildPlan(orgId, parsed);
  if (!plan) return { ok: false, error: "error" };
  // Всё уже загружено другими выписками — пустую выписку не заводим.
  if (plan.newRows.length === 0) return { ok: false, error: "fuelStatementNothingNew" };

  const supabase = await createClient();

  // ── Станции: новые заводим. Короткое имя составляется само (05.10: человека больше
  // не спрашиваем), правится потом в «Договорных ценах».
  if (plan.newStations.length) {
    const names = shortNamesFor(plan.newStations, session.organization.site_city);
    const stationRows = plan.newStations.map((raw) => {
      const parts = splitStation(raw);
      return {
        organization_id: orgId, provider, name_raw: raw,
        short_name: names[raw] ?? "",
        address: parts.address, postal_code: parts.postalCode, city: parts.city, is_partner: parts.isPartner,
      };
    });
    // Однородные строки (все ключи у каждой) — пакетная вставка безопасна. Параллельная загрузка
    // могла завести ту же станцию — дубль пропускаем, id читаем ниже.
    const { error } = await supabase.from("fuel_stations")
      .upsert(stationRows, { onConflict: "organization_id,provider,name_raw", ignoreDuplicates: true });
    if (error) {
      console.error("[fuel-statements] stations insert:", error.message);
      await trackAction(session, "importFuelStatement", errorResult(error.code));
      return { ok: false, error: "error" };
    }
  }
  const stationsRead = await readAll<{ id: string; name_raw: string }>((from, to) => supabase.from("fuel_stations")
    .select("id, name_raw").eq("organization_id", orgId).eq("provider", provider).order("id").range(from, to));
  if (stationsRead.error) {
    console.error("[fuel-statements] stations read:", stationsRead.error.message);
    return { ok: false, error: "error" };
  }
  const stationIds = new Map(stationsRead.data.map((s) => [s.name_raw, s.id]));
  if (plan.newRows.some((r) => !stationIds.has(r.stationRaw))) {
    console.error("[fuel-statements] station missing after insert (RLS?)");
    return { ok: false, error: "error" };
  }

  // ── Выписка
  const { data: st, error: stErr } = await supabase.from("fuel_statements").insert({
    organization_id: orgId, provider, file_name: file.name.slice(0, 120), file_sha256: file.sha,
    period_from: plan.periodFrom, period_to: plan.periodTo,
    rows_total: plan.rowsTotal, rows_new: plan.newRows.length, rows_known: plan.knownKeys.length,
    uploaded_by: session.userId,
  }).select("id").single();
  if (stErr || !st) {
    await trackAction(session, "importFuelStatement", errorResult(stErr?.code));
    if (stErr?.code === "23505") return { ok: false, error: "fuelStatementAlreadyLoaded" };
    console.error("[fuel-statements] statement insert:", stErr?.message);
    return { ok: false, error: "error" };
  }
  const statementId = st.id as string;

  // ── Заправки. Однородные строки — одна пакетная вставка на кусок.
  const rows = plan.newRows.map((r) => ({
    organization_id: orgId, statement_id: statementId, provider, card_number_raw: r.cardNumber, card_label_raw: r.cardLabel,
    occurred_local: r.occurredLocal, occurred_at: localToUtcIso(r.occurredLocal, tz), liters: r.liters, product: r.product,
    product_raw: r.productRaw, pump_amount_gross: r.pumpAmountGross, station_id: stationIds.get(r.stationRaw)!,
  }));
  const insertedIds: string[] = [];
  for (let i = 0; i < rows.length; i += INSERT_CHUNK) {
    const part = rows.slice(i, i + INSERT_CHUNK);
    const { data, error } = await supabase.from("fuel_transactions").insert(part).select("id");
    if (error || (data ?? []).length !== part.length) {
      console.error("[fuel-statements] transactions insert:", error?.message ?? `inserted ${(data ?? []).length} of ${part.length}`);
      // Полувыписку не оставляем: откат функцией 151. Если и он не прошёл — отдельный код,
      // чтобы человек не принял частичную загрузку за обычный сбой и не грузил файл повторно.
      const { error: rbErr } = await supabase.rpc("delete_fuel_statement", { p_statement: statementId });
      if (rbErr) {
        console.error("[fuel-statements] rollback failed:", statementId, rbErr.message);
        await trackAction(session, "importFuelStatement", errorResult("rollbackFailed"));
        return { ok: false, error: "fuelStatementRollbackFailed" };
      }
      await trackAction(session, "importFuelStatement", errorResult(error?.code));
      // 23505 — те же заправки только что вставила параллельная загрузка; откат прошёл, повтор
      // покажет их знакомыми.
      if (error?.code === "23505") return { ok: false, error: "fuelStatementConflictRetry" };
      return { ok: false, error: "error" };
    }
    insertedIds.push(...(data ?? []).map((d) => d.id as string));
  }

  // ── Архив исходника. Провал не откатывает импорт: archive_path остаётся пустым.
  const path = fuelStatementArchivePath(orgId, statementId);
  let archived = false;
  const { error: upErr } = await supabase.storage.from("imports").upload(path, file.buffer, { contentType: XLSX_TYPE, upsert: false });
  if (upErr) {
    console.error("[fuel-statements] archive upload:", upErr.message);
  } else {
    const { data: marked, error: markErr } = await supabase.from("fuel_statements").update({ archive_path: path })
      .eq("id", statementId).eq("organization_id", orgId).select("id");
    if (!markErr && (marked ?? []).length === 1) {
      archived = true;
    } else {
      // Файл без ссылки из выписки не найдёт ни откат, ни чистка 90 дней — убираем сразу.
      console.error("[fuel-statements] archive mark:", markErr?.message ?? "0 rows");
      const { error: rmErr } = await supabase.storage.from("imports").remove([path]);
      if (rmErr) console.error("[fuel-statements] orphan archive left:", path, rmErr.message);
    }
  }

  // ── Привязка и цена новых строк. Строки уже в базе: провал пересчёта не отменяет загрузку,
  // его догонит «Пересчитать» или следующий пересчёт (импорт, цены, передачи карт).
  let recomputed = false;
  try {
    const { failed } = await recomputeTransactions(orgId, tz, { ids: insertedIds });
    recomputed = failed === 0;
  } catch (e) {
    console.error("[fuel-statements] recompute after import:", e);
  }
  // Находки — ПОСЛЕ привязки (правила читают пересчитанные колонки строки) и только по
  // половинам счёта, которых коснулась выписка.
  await recomputeFindingsQuietly(orgId, tz, "fuel-statements: import", {
    halves: withNeighbourHalves(halvesBetween(plan.periodFrom, plan.periodTo)),
  });

  await trackAction(session, "importFuelStatement", "ok");
  revalidatePath("/fuel", "layout");
  return { ok: true, statementId, rowsNew: insertedIds.length, rowsKnown: plan.knownKeys.length, archived, recomputed };
}

export async function deleteStatement(id: string): Promise<{ ok: boolean; deleted?: number; error?: string; reviewed?: number }> {
  const session = await requireFuelEdit();
  const orgId = session.organization.id;
  if (typeof id !== "string" || !UUID_RE.test(id)) return { ok: false, error: "notFound" };
  const supabase = await createClient();
  const { data: st, error: readErr } = await supabase.from("fuel_statements").select("id, archive_path, period_from, period_to, source_kind")
    .eq("id", id).eq("organization_id", orgId).maybeSingle();
  if (readErr) {
    console.error("[fuel-statements] delete read:", readErr.message);
    return { ok: false, error: "error" };
  }
  if (!st) return { ok: false, error: "notFound" };
  // Счёт убирают своим откатом (rollbackInvoice → delete_fuel_invoice): он снимает
  // подтверждения с чужих строк и своё слагаемое итога. Здесь это ушло бы мимо —
  // база (187) тоже откажет, но причину лучше назвать до запроса.
  if (st.source_kind === "invoice_pdf") return { ok: false, error: "fuelStatementIsInvoice" };

  const { data, error } = await supabase.rpc("delete_fuel_statement", { p_statement: id });
  if (error) {
    await trackAction(session, "deleteFuelStatement", errorResult(error.code));
    if (error.message.includes("statement_too_old")) return { ok: false, error: "fuelStatementTooOld" };
    // 187: строки выписки уже подтвердил счёт — сначала откатывают его.
    if (error.message.includes("fuel_statement_confirmed_by_invoice")) return { ok: false, error: "fuelStatementConfirmedByInvoice" };
    if (error.message.includes("statement_is_invoice")) return { ok: false, error: "fuelStatementIsInvoice" };
    if (error.message.includes("not_found")) return { ok: false, error: "notFound" };
    // Разобранные находки держат выписку (158). Число приходит в тексте отказа —
    // человеку нужно знать, СКОЛЬКО разбора он потеряет, иначе голое «Ошибка»
    // выглядит как сбой, и кнопку жмут второй раз.
    const reviewed = /statement_has_reviewed_findings:(\d+)/.exec(error.message);
    if (reviewed) return { ok: false, error: "fuelStatementHasFindings", reviewed: Number(reviewed[1]) };
    if (error.code === "42501") return { ok: false, error: "forbidden" };
    console.error("[fuel-statements] delete:", error.message);
    return { ok: false, error: "error" };
  }

  // Выписки больше нет — файл без ссылки политика 151 разрешает удалить. Провал не возвращает
  // выписку, только оставляет лишний файл: пишем в лог.
  const archivePath = st.archive_path as string | null;
  // Второй слой к ограничению 151: удаляем только ровно свой путь, иначе не трогаем бакет.
  // Путь строим из id прочитанной строки, а не из аргумента: uuid в верхнем регистре прошёл бы
  // выборку, но не сравнение строк, и файл остался бы в бакете.
  if (archivePath && archivePath !== fuelStatementArchivePath(orgId, st.id as string)) {
    console.error("[fuel-statements] unexpected archive_path, file not removed:", id);
  } else if (archivePath) {
    const { data: removed, error: rmErr } = await supabase.storage.from("imports").remove([archivePath]);
    if (rmErr || (removed ?? []).length === 0) {
      console.error("[fuel-statements] archive remove:", archivePath, rmErr?.message ?? "0 objects");
    }
  }

  // Строк этой выписки больше нет: их находки обязаны уйти в resolved_gone, а соседние —
  // пересчитаться без них. Статусы разобранных находок при этом остаются (158).
  await recomputeFindingsQuietly(orgId, session.organization.timezone, "fuel-statements: rollback", {
    halves: withNeighbourHalves(halvesBetween(String(st.period_from ?? ""), String(st.period_to ?? ""))),
  });
  await trackAction(session, "deleteFuelStatement", "ok");
  revalidatePath("/fuel", "layout");
  return { ok: true, deleted: data as number };
}

export async function recomputeAll(): Promise<{ ok: boolean; updated?: number; failed?: number; error?: string }> {
  const session = await requireFuelEdit();
  try {
    const { updated, failed } = await recomputeTransactions(session.organization.id, session.organization.timezone);
    // Кнопка «Пересчитать»: находки без ограничения половинами — по всему, где есть данные.
    await recomputeFindingsQuietly(session.organization.id, session.organization.timezone, "fuel-statements: recomputeAll");
    await trackAction(session, "recomputeFuelTransactions", "ok");
    revalidatePath("/fuel", "layout");
    return { ok: true, updated, failed };
  } catch (e) {
    console.error("[fuel-statements] recompute:", e);
    await trackAction(session, "recomputeFuelTransactions", errorResult(null));
    return { ok: false, error: "error" };
  }
}
