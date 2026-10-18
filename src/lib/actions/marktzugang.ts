// src/lib/actions/marktzugang.ts — Marktzugang v2: реестр компании, отметки
// «не относится», профиль, регистрация BNetzA, Geschäftsführer, субподрядчики.
"use server";

import { revalidatePath } from "next/cache";
import { ActionError } from "@/lib/actions/action-error";
import { explainDbError } from "@/lib/actions/explain-error";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  assertCanWrite,
  canEditModule,
  getSessionContext,
  hasModuleEditRight,
  hasOrgContext,
  refuseEdit,
} from "@/lib/auth/session";
import { companyIdOf } from "@/lib/auth/active-org";
import { recordAuditEvent } from "@/lib/audit/log";
import { STORAGE_BUCKETS } from "@/lib/storage/paths";
import { todayIn } from "@/lib/i18n/datetime";
import { assertUploadedObject, cleanFileName, removeUploadedObject } from "@/lib/storage/uploaded-object-server";
import { readFileFacts } from "@/lib/marktzugang/file-facts-server";
import { companyOrgIds, getMaCatalog, getMaState, inMaFolder } from "@/lib/marktzugang/query";
import { extractPages, loadPdf } from "@/lib/marktzugang/recognize-server";
import { factFieldsFor } from "@/lib/marktzugang/rules";
import { issueDateRequired } from "@/lib/marktzugang/trackers";
import { submissionRecipient } from "@/lib/marktzugang/export-kinds";
import { PDFDocument } from "pdf-lib";
import type { MaDocType, MaLegalForm, MaRegistrationStatus } from "@/types/database";

const MA_PATHS = ["/marktzugang", "/marktzugang/documents", "/marktzugang/lists/[code]", "/reminders"];

function revalidateMa() {
  for (const p of MA_PATHS) revalidatePath(p, p.includes("[") ? "page" : undefined);
  revalidatePath("/marktzugang/profile");
}

/**
 * Гард записи Marktzugang. Порядок задаёт текст отказа (образец — requireAdmin):
 * сначала право на модуль → «нет прав»; потом подписка → «только чтение»;
 * `canEditModule` последним — он же закрывает наблюдателя платформы без сеанса
 * поддержки. Реестр — у компании (207): депо пишет в реестр своей компании.
 */
async function requireMaEdit() {
  const session = await getSessionContext();
  if (!hasOrgContext(session)) throw new ActionError("Unauthorized");
  if (!hasModuleEditRight(session, "marktzugang")) throw refuseEdit(session);
  assertCanWrite(session);
  if (!canEditModule(session, "marktzugang")) throw new ActionError("Forbidden");
  const companyId = session.company?.id ?? companyIdOf(session.organization!);
  return { session, companyId, orgId: session.organization!.id };
}

/** Админ головной организации — тем же хелпером, что у политик (207). */
/**
 * Закрытые документы — админ головной БЕЗ сеанса поддержки (207,
 * `ma_restricted_company_ids`; решение владельца 29.09).
 */
async function canHandleRestricted(companyId: string): Promise<boolean> {
  const supabase = await createClient();
  const { data } = await supabase.rpc("ma_restricted_company_ids");
  return ((data as string[] | null) ?? []).includes(companyId);
}

async function isCompanyAdmin(companyId: string): Promise<boolean> {
  const supabase = await createClient();
  const { data } = await supabase.rpc("ma_admin_company_ids");
  return ((data as string[] | null) ?? []).includes(companyId);
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function dateOrNull(v: unknown): string | null {
  const s = String(v ?? "").trim();
  if (!s) return null;
  if (!DATE_RE.test(s) || Number.isNaN(Date.parse(s))) throw new ActionError("invalid_date");
  return s;
}

function intOrNull(v: unknown): number | null {
  const s = String(v ?? "").trim();
  if (!s) return null;
  const n = Number(s);
  if (!Number.isInteger(n) || n < 1 || n > 500) throw new ActionError("maErrPages");
  return n;
}

async function audit(orgId: string, userId: string, entityType: string, entityId: string, action: string, payload: Record<string, unknown>) {
  await recordAuditEvent({ organizationId: orgId, actorId: userId, entityType, entityId, action, payload });
}

// ── Документы ────────────────────────────────────────────────────────────────

export type MaDocumentInput = {
  doc_type: string;
  instance_key?: string | null;
  issued_on?: string | null;
  valid_until?: string | null;
  page_from?: number | string | null;
  page_to?: number | string | null;
  note?: string;
};

type CheckedDoc = {
  type: MaDocType;
  instance_key: string | null;
  issued_on: string | null;
  valid_until: string | null;
  page_from: number | null;
  page_to: number | null;
  note: string;
};

/** Тип из справочника, экземпляр своей компании, даты по правилу типа. */
async function checkDocInput(input: MaDocumentInput, companyId: string, today: string): Promise<CheckedDoc> {
  const catalog = await getMaCatalog();
  const type = catalog.docTypes.get(String(input.doc_type ?? ""));
  if (!type || type.active_to !== null) throw new ActionError("invalid_doc_type");

  let instance_key: string | null = null;
  const rawKey = String(input.instance_key ?? "").trim();
  if (type.instance_kind === "insurer") {
    if (!catalog.insurers.has(rawKey)) throw new ActionError("maErrInstanceRequired");
    instance_key = rawKey;
  } else if (type.instance_kind === "director") {
    const supabase = await createClient();
    const { data } = await supabase
      .from("ma_directors")
      .select("id")
      .eq("id", rawKey)
      .eq("organization_id", companyId)
      .maybeSingle();
    if (!data) throw new ActionError("maErrInstanceRequired");
    instance_key = rawKey;
  } else if (type.instance_kind === "gemeinde") {
    if (rawKey.length < 2 || rawKey.length > 120) throw new ActionError("maErrInstanceRequired");
    instance_key = rawKey;
  }

  const issued_on = dateOrNull(input.issued_on);
  const valid_until = dateOrNull(input.valid_until);
  // Срок считается от даты выдачи, у лицензий и страховок — по дате «до».
  // Срок по «gültig bis» (лицензии, страховки, квал. UBB BG) — дата «до»
  // обязательна: без неё лицензия была бы зелёной вечно (QA 29.09).
  if (type.validity_source === "explicit_until" && !valid_until) throw new ActionError("valid_until_required");
  // Дата выдачи — всегда, кроме «gültig bis»-типов без лимита возраста в
  // списках (страховки): иначе полугодовой лимит списка Auftraggeber молча не действует (T2).
  if (!issued_on && issueDateRequired(type, catalog.items)) throw new ActionError("issued_on_required");
  // Выдан в будущем — опечатка в годе: справка продлилась бы на десятилетия.
  if (issued_on && issued_on > today) throw new ActionError("maErrIssuedFuture");
  if (issued_on && valid_until && valid_until < issued_on) throw new ActionError("invalid_date_range");

  const page_from = intOrNull(input.page_from);
  const page_to = intOrNull(input.page_to) ?? page_from;
  if (page_to !== null && page_from === null) throw new ActionError("maErrPages");
  if (page_from !== null && page_to !== null && page_to < page_from) throw new ActionError("maErrPages");

  return { type, instance_key, issued_on, valid_until, page_from, page_to, note: String(input.note ?? "").trim().slice(0, 500) };
}

/** Путь уже записан в реестре компании (пакет или документ) — служебным ключом: «не вижу» ≠ «нет». */
async function pathInUse(companyId: string, filePath: string): Promise<boolean> {
  const admin = createAdminClient();
  const [batches, docs] = await Promise.all([
    admin.from("ma_upload_batches").select("id").eq("organization_id", companyId).eq("file_path", filePath).limit(1),
    admin.from("ma_documents").select("id").eq("organization_id", companyId).eq("file_path", filePath).limit(1),
  ]);
  if (batches.error || docs.error) return true;
  return Boolean(batches.data?.length || docs.data?.length);
}

/** Путь лежит в папке Marktzugang компании или её депо (файлы до v2 остались в `<depot>/pq/`, 209). */
async function inCompanyFolder(companyId: string, filePath: string): Promise<boolean> {
  return inMaFolder(filePath, await companyOrgIds(companyId), true);
}

/**
 * Файл лежит в папке, которая соответствует закрытости строки: открытый — в
 * `pq/`, закрытый — в `pq-restricted/`. Там, где служебный ключ режет или
 * переносит файл по пути из строки, одной «папки компании» мало: путь закрытого
 * исходника у открытой строки вынес бы его в открытую папку (QA этапа 3).
 */
async function inOwnFolder(companyId: string, filePath: string, restricted: boolean): Promise<boolean> {
  return filePath.split("/")[1] === (restricted ? "pq-restricted" : "pq") && (await inCompanyFolder(companyId, filePath));
}

/** Предыдущая действующая версия того же документа — в историю (R-E7). */
async function previousVersion(
  companyId: string,
  docType: string,
  instanceKey: string | null,
  excludeId: string | null = null,
): Promise<string | null> {
  const supabase = await createClient();
  let q = supabase
    .from("ma_documents")
    .select("id")
    .eq("organization_id", companyId)
    .eq("doc_type", docType)
    .eq("status", "ok")
    .order("issued_on", { ascending: false, nullsFirst: false })
    .order("created_at", { ascending: false })
    .limit(1);
  q = instanceKey === null ? q.is("instance_key", null) : q.eq("instance_key", instanceKey);
  if (excludeId) q = q.neq("id", excludeId);
  const { data } = await q;
  return (data?.[0]?.id as string | undefined) ?? null;
}

/**
 * Новый документ с новым файлом. Файл браузер уже положил в папку компании
 * (`<company>/pq/`, закрытые типы — `<company>/pq-restricted/`, П8). Сервер
 * сверяет путь, считает хеш и страницы и отказывает двойнику (R-E6) до записи.
 * Ручной ввод типа и дат = подтверждение (Р6): документ сразу идёт в сроки.
 */
export async function addMaDocument(input: MaDocumentInput & { file_path?: string | null; file_name?: string | null }) {
  const { session, companyId, orgId } = await requireMaEdit();
  const doc = await checkDocInput(input, companyId, todayIn(session.organization!.timezone));
  const restricted = doc.type.sensitivity === "high";
  if (restricted && !(await canHandleRestricted(companyId))) throw new ActionError("maErrRestrictedAdminOnly");

  const supabase = await createClient();
  const filePath = String(input.file_path ?? "").trim() || null;
  let batchId: string | null = null;
  let pages: number | null = null;

  if (filePath) {
    const folder = `${companyId}/${restricted ? "pq-restricted" : "pq"}/`;
    await assertUploadedObject(filePath, folder);
    // Путь обязан быть НОВЫМ объектом этого вызова: ниже при отказе он
    // удаляется служебным ключом, и подсунутый путь чужого документа стёр бы
    // его файл в обход «удаляет админ или автор» (ревью 29.09).
    if (await pathInUse(companyId, filePath)) throw new ActionError("Forbidden");
    let facts;
    try {
      facts = await readFileFacts(filePath);
    } catch {
      throw new ActionError("errUploadFailed");
    }
    pages = facts.pages;
    // Двойник — по хешу в пределах компании; отменённые пакеты не мешают.
    const { data: dup } = await supabase
      .from("ma_upload_batches")
      .select("id, file_name, created_at")
      .eq("organization_id", companyId)
      .eq("file_hash", facts.hash)
      .is("discarded_at", null)
      .maybeSingle();
    if (dup) {
      await removeUploadedObject(filePath);
      throw new ActionError("maErrDuplicateFile");
    }
    if (doc.page_to !== null && pages !== null && doc.page_to > pages) {
      await removeUploadedObject(filePath);
      throw new ActionError("maErrPages");
    }
    const { data: batch, error: batchError } = await supabase
      .from("ma_upload_batches")
      .insert({
        organization_id: companyId,
        file_path: filePath,
        // Имя файла закрытого документа — сведения о нём (часто фамилия), а
        // строку пакета читает любой с просмотром (QA 29.09, S3).
        file_name: restricted ? "" : cleanFileName(input.file_name),
        file_hash: facts.hash,
        pages,
        status: "done",
        created_by: session.userId,
      })
      .select("id")
      .single();
    if (batchError) {
      await removeUploadedObject(filePath);
      throw new ActionError(explainDbError(batchError));
    }
    batchId = batch.id as string;
  }

  const supersedes = await previousVersion(companyId, doc.type.code, doc.instance_key);
  const { data: row, error } = await supabase
    .from("ma_documents")
    .insert({
      organization_id: companyId,
      doc_type: doc.type.code,
      instance_key: doc.instance_key,
      label: "",
      issued_on: doc.issued_on,
      valid_until: doc.valid_until,
      note: doc.note,
      file_path: filePath,
      file_name: filePath ? cleanFileName(input.file_name) : "",
      batch_id: batchId,
      page_from: doc.page_from,
      page_to: doc.page_to,
      status: "ok",
      confirmed_at: new Date().toISOString(),
      supersedes_id: supersedes,
      created_by: session.userId,
    })
    .select("id")
    .single();
  if (error) {
    if (batchId) await supabase.from("ma_upload_batches").update({ discarded_at: new Date().toISOString() }).eq("id", batchId);
    if (filePath) await removeUploadedObject(filePath);
    throw new ActionError(explainDbError(error));
  }

  await audit(orgId, session.userId, "ma_document", row.id as string, "created", {
    company_id: companyId,
    doc_type: doc.type.code,
    instance_key: doc.instance_key,
    issued_on: doc.issued_on,
    valid_until: doc.valid_until,
    pages: doc.page_from ? `${doc.page_from}-${doc.page_to}` : null,
  });
  revalidateMa();
  return { id: row.id as string, batchId, pages };
}

/**
 * Ещё один документ из уже загруженного файла (пакет: страницы 3–4 — другая
 * справка). Закрытый тип так не добавить: его файл обязан лежать отдельно в
 * закрытой папке, а страницы пакета видны всем с правом на реестр.
 */
export async function addMaDocumentFromBatch(input: MaDocumentInput & { batch_id: string }) {
  const { session, companyId, orgId } = await requireMaEdit();
  const doc = await checkDocInput(input, companyId, todayIn(session.organization!.timezone));
  const supabase = await createClient();
  const { data: batch } = await supabase
    .from("ma_upload_batches")
    .select("id, file_path, file_name, pages, discarded_at, result, status")
    .eq("id", String(input.batch_id ?? ""))
    .eq("organization_id", companyId)
    .maybeSingle();
  if (!batch || batch.discarded_at) throw new ActionError("errRecordGone");
  // Пакет, разрезанный ИИ (этап 3), своего файла больше не имеет; пакет в
  // обработке трогать нельзя — ИИ сейчас разложит его сам (прогулка, п. 8).
  if ((batch.result as { split?: boolean } | null)?.split || !batch.file_path) throw new ActionError("errRecordGone");
  // ИИ-пакет (processing/failed) вручную не размечаем: «Повторить» потом удалил бы
  // исходник под ручным документом (QA этапа 3).
  if (batch.status === "processing" || batch.status === "failed") throw new ActionError("maAiBusy");
  if (doc.type.sensitivity === "high" && !(await canHandleRestricted(companyId))) throw new ActionError("maErrRestrictedAdminOnly");
  const batchRestricted = String(batch.file_path).startsWith(`${companyId}/pq-restricted/`);
  if ((doc.type.sensitivity === "high") !== batchRestricted) throw new ActionError("maErrRestrictedOwnFile");
  if (doc.page_to !== null && batch.pages !== null && doc.page_to > (batch.pages as number)) {
    throw new ActionError("maErrPages");
  }

  const supersedes = await previousVersion(companyId, doc.type.code, doc.instance_key);
  const { data: row, error } = await supabase
    .from("ma_documents")
    .insert({
      organization_id: companyId,
      doc_type: doc.type.code,
      instance_key: doc.instance_key,
      label: "",
      issued_on: doc.issued_on,
      valid_until: doc.valid_until,
      note: doc.note,
      file_path: batch.file_path,
      file_name: batch.file_name,
      batch_id: batch.id,
      page_from: doc.page_from,
      page_to: doc.page_to,
      status: "ok",
      confirmed_at: new Date().toISOString(),
      supersedes_id: supersedes,
      created_by: session.userId,
    })
    .select("id")
    .single();
  if (error) throw new ActionError(explainDbError(error));

  await audit(orgId, session.userId, "ma_document", row.id as string, "created", {
    company_id: companyId,
    doc_type: doc.type.code,
    instance_key: doc.instance_key,
    batch_id: batch.id,
    pages: doc.page_from ? `${doc.page_from}-${doc.page_to}` : null,
  });
  revalidateMa();
  return { id: row.id as string };
}

/**
 * Исправить тип, экземпляр, даты, страницы (прогулка B3). Прежние значения —
 * в журнал. Документ из неподтверждённого после правки становится
 * подтверждённым: человек сам посмотрел и ввёл даты (Р6).
 * Смена чувствительности запрещена: файл закрытого типа живёт в другой папке.
 */
export async function updateMaDocument(input: MaDocumentInput & { id: string; confirm?: boolean }) {
  const { session, companyId, orgId } = await requireMaEdit();
  const doc = await checkDocInput(input, companyId, todayIn(session.organization!.timezone));
  const supabase = await createClient();
  const { data: before } = await supabase
    .from("ma_documents")
    .select("id, doc_type, instance_key, issued_on, valid_until, page_from, page_to, note, status, restricted, batch_id, file_path, extracted")
    .eq("id", String(input.id ?? ""))
    .eq("organization_id", companyId)
    .maybeSingle();
  if (!before) throw new ActionError("errRecordGone");
  const { data: batch } = before.batch_id
    ? await supabase.from("ma_upload_batches").select("pages, result").eq("id", before.batch_id).maybeSingle()
    : { data: null };
  // У документа, вырезанного ИИ из пакета, файл свой — страницы исходного
  // пакета только для справки, правкой их не меняют (прогулка этапа 3, п. 9).
  const ownFile = Boolean((batch?.result as { split?: boolean } | null)?.split);
  if (!ownFile && batch?.pages != null && doc.page_to !== null && doc.page_to > (batch.pages as number)) {
    throw new ActionError("maErrPages");
  }
  const pages = ownFile ? { page_from: before.page_from, page_to: before.page_to } : { page_from: doc.page_from, page_to: doc.page_to };

  const confirm = input.confirm === true || before.status === "needs_confirmation";
  // Версия — при подтверждении, а не при вставке: у распознанного ИИ документа
  // касса или тип могли быть неверными (прогулка этапа 3, п. 13).
  // Сменили тип или кассу у подтверждённого — прежняя версия тоже другая: иначе
  // в «Истории» IHK висела бы GZR, которую документ «заменил» (QA 29.09, L1).
  const kindChanged = before.doc_type !== doc.type.code || (before.instance_key ?? null) !== (doc.instance_key ?? null);
  const supersedes =
    confirm || kindChanged ? await previousVersion(companyId, doc.type.code, doc.instance_key, before.id as string) : undefined;
  const now = new Date().toISOString();
  const toRestricted = doc.type.sensitivity === "high";
  const extracted = (before.extracted ?? {}) as Record<string, unknown>;
  const patch = {
    doc_type: doc.type.code,
    instance_key: doc.instance_key,
    issued_on: doc.issued_on,
    valid_until: doc.valid_until,
    ...pages,
    note: doc.note,
    ...(confirm ? { status: "ok", confirmed_at: now, supersedes_id: supersedes } : kindChanged ? { supersedes_id: supersedes } : {}),
    // Стал закрытым — содержимое, прочитанное ИИ, не остаётся: у закрытых
    // типов хранится только «подписан» (ст. 10 DSGVO, § 10; QA 29.09, J5).
    ...(toRestricted && !before.restricted
      ? {
          extracted: {
            ...(extracted.signed !== undefined ? { signed: extracted.signed } : {}),
            ...(extracted.recognized_type !== undefined ? { recognized_type: extracted.recognized_type } : {}),
            ...(extracted.model !== undefined ? { model: extracted.model } : {}),
          },
        }
      : {}),
  };

  if (Boolean(before.restricted) !== toRestricted) {
    // Смена чувствительности (ИИ спутал GZR с Führungszeugnis, справку кассы с
    // Mitgliedsbescheinigung GF): файл переезжает между `pq/` и `pq-restricted/`.
    // В закрытые переводит любой с правом, из закрытых — админ компании
    // (остальные закрытую строку и не видят). Файл должен быть своим, не общим
    // файлом пакета (прогулка этапа 3, п. 1).
    if (before.restricted && !(await canHandleRestricted(companyId))) throw new ActionError("maErrRestrictedAdminOnly");
    const adminDb = createAdminClient();
    let filePath = before.file_path as string | null;
    if (filePath && !(await inOwnFolder(companyId, filePath, Boolean(before.restricted)))) throw new ActionError("Forbidden");
    if (filePath) {
      const { data: shared } = await adminDb
        .from("ma_documents")
        .select("id")
        .eq("organization_id", companyId)
        .eq("file_path", filePath)
        .neq("id", before.id)
        .limit(1);
      if (shared?.length) throw new ActionError("maErrRestrictedOwnFile");
      const target = `${companyId}/${toRestricted ? "pq-restricted" : "pq"}/${filePath.slice(filePath.lastIndexOf("/") + 1)}`;
      const { error: mvError } = await adminDb.storage.from(STORAGE_BUCKETS.documents).move(filePath, target);
      if (mvError) throw new ActionError("errSaveFailed");
      // Файл был файлом пакета (ручная разметка этапа 2) — путь пакета следом.
      await adminDb
        .from("ma_upload_batches")
        .update({ file_path: target })
        .eq("organization_id", companyId)
        .eq("file_path", filePath);
      filePath = target;
    }
    const { data, error } = await adminDb
      .from("ma_documents")
      .update({ ...patch, file_path: filePath, ...(confirm ? { confirmed_by: session.userId } : {}) })
      .eq("id", before.id)
      .eq("organization_id", companyId)
      .select("id");
    if (error || !data?.length) {
      if (filePath && filePath !== before.file_path) {
        await adminDb.storage.from(STORAGE_BUCKETS.documents).move(filePath, before.file_path as string);
      }
      throw new ActionError(error ? explainDbError(error) : "errNoRightsHere");
    }
  } else {
    const { data, error } = await supabase
      .from("ma_documents")
      .update(patch)
      .eq("id", before.id)
      .eq("organization_id", companyId)
      .select("id");
    if (error) throw new ActionError(explainDbError(error));
    if (!data?.length) throw new ActionError("errNoRightsHere");
  }

  await audit(orgId, session.userId, "ma_document", before.id as string, confirm && before.status !== "ok" ? "confirmed" : "updated", {
    company_id: companyId,
    before: {
      doc_type: before.doc_type,
      instance_key: before.instance_key,
      issued_on: before.issued_on,
      valid_until: before.valid_until,
      pages: before.page_from ? `${before.page_from}-${before.page_to}` : null,
      status: before.status,
    },
    after: {
      doc_type: doc.type.code,
      instance_key: doc.instance_key,
      issued_on: doc.issued_on,
      valid_until: doc.valid_until,
      pages: doc.page_from ? `${doc.page_from}-${doc.page_to}` : null,
    },
  });
  revalidateMa();
}

/** «Снять подтверждение»: документ выходит из сроков и снова ждёт проверки. */
export async function unconfirmMaDocument(input: { id: string }) {
  const { session, companyId, orgId } = await requireMaEdit();
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("ma_documents")
    .update({ status: "needs_confirmation", confirmed_at: null })
    .eq("id", String(input.id ?? ""))
    .eq("organization_id", companyId)
    .eq("status", "ok")
    .select("id, doc_type");
  if (error) throw new ActionError(explainDbError(error));
  if (!data?.length) throw new ActionError("errRecordGone");
  await audit(orgId, session.userId, "ma_document", data[0].id as string, "unconfirmed", {
    company_id: companyId,
    doc_type: data[0].doc_type,
  });
  revalidateMa();
}

/**
 * Удалить запись: админ компании — любую, остальные — только свою («отозвать
 * своё», B3; то же правило у политики 209). Файл уходит, только если на него
 * больше не ссылается ни один документ пакета: иначе «отозвать страницы 3–4»
 * стёрло бы и справку на страницах 1–2.
 */
export async function deleteMaDocument(input: { id: string }) {
  const { session, companyId, orgId } = await requireMaEdit();
  const supabase = await createClient();
  const { data: row } = await supabase
    .from("ma_documents")
    .select("id, doc_type, instance_key, file_path, batch_id, created_by, restricted")
    .eq("id", String(input.id ?? ""))
    .eq("organization_id", companyId)
    .maybeSingle();
  if (!row) throw new ActionError("errRecordGone");
  const admin = await isCompanyAdmin(companyId);
  if (!admin && row.created_by !== session.userId) throw new ActionError("maErrDeleteOwnOnly");

  const { data: deleted, error } = await supabase
    .from("ma_documents")
    .delete()
    .eq("id", row.id)
    .eq("organization_id", companyId)
    .select("id");
  if (error) throw new ActionError(explainDbError(error, "errDeleteFailed"));
  if (!deleted?.length) throw new ActionError("maErrDeleteOwnOnly");

  if (row.file_path) await releaseFile(companyId, row.file_path as string, row.batch_id as string | null);

  await audit(orgId, session.userId, "ma_document", row.id as string, "deleted", {
    company_id: companyId,
    doc_type: row.doc_type,
    instance_key: row.instance_key,
    own: row.created_by === session.userId,
  });
  revalidateMa();
}

/** На путь ссылается другой пакет (не `batchId`) или любой документ компании. */
async function fileReferenced(companyId: string, filePath: string, batchId: string | null): Promise<boolean> {
  const adminDb = createAdminClient();
  const [{ data: owners }, { data: docs }] = await Promise.all([
    adminDb.from("ma_upload_batches").select("id").eq("organization_id", companyId).eq("file_path", filePath),
    adminDb.from("ma_documents").select("id").eq("organization_id", companyId).eq("file_path", filePath).limit(1),
  ]);
  return (owners ?? []).some((b) => b.id !== batchId) || Boolean(docs?.length);
}

/**
 * Файл больше никому не нужен — пакет отменяется, объект удаляется служебным
 * ключом (удалять в папке Marktzugang по политике может только админ, а отозвать
 * своё — автор). Путь сверен с папкой компании.
 */
async function releaseFile(companyId: string, filePath: string, batchId: string | null) {
  if (!(await inCompanyFolder(companyId, filePath))) return;
  const adminDb = createAdminClient();
  // Файл принадлежит пакету — удалять можно только файл СВОЕГО пакета: путь
  // строки обычного документа правится через PostgREST, и подставленный путь
  // чужого пакета иначе стёр бы его файл (ревью 29.09).
  if (await fileReferenced(companyId, filePath, batchId)) return;
  // Пакет отменяется только вместе с последним документом: у пакета, разрезанного
  // ИИ, у каждого документа свой файл, и удаление одного не должно освобождать
  // хеш всего пакета (прогулка этапа 3, п. 3).
  if (batchId) {
    const { data: left } = await adminDb.from("ma_documents").select("id").eq("batch_id", batchId).limit(1);
    if (!left?.length) {
      await adminDb
        .from("ma_upload_batches")
        .update({ discarded_at: new Date().toISOString() })
        .eq("id", batchId)
        .eq("organization_id", companyId);
    }
  }
  const { error } = await adminDb.storage.from(STORAGE_BUCKETS.documents).remove([filePath]);
  if (error) console.error("[marktzugang] file not removed:", error.message);
}

/** Файл без документов (загрузили и не разметили) — убрать. */
export async function discardMaBatch(input: { id: string }) {
  const { session, companyId, orgId } = await requireMaEdit();
  const supabase = await createClient();
  const { data: batch } = await supabase
    .from("ma_upload_batches")
    .select("id, file_path, created_by, discarded_at")
    .eq("id", String(input.id ?? ""))
    .eq("organization_id", companyId)
    .maybeSingle();
  if (!batch || batch.discarded_at) throw new ActionError("errRecordGone");
  const { data: used } = await supabase.from("ma_documents").select("id").eq("batch_id", batch.id).limit(1);
  if (used?.length) throw new ActionError("maErrBatchInUse");
  if (batch.created_by !== session.userId && !(await isCompanyAdmin(companyId))) throw new ActionError("maErrDeleteOwnOnly");
  if (!batch.file_path) throw new ActionError("maErrBatchInUse");
  await releaseFile(companyId, batch.file_path as string, batch.id as string);
  await audit(orgId, session.userId, "ma_upload_batch", batch.id as string, "discarded", { company_id: companyId });
  revalidateMa();
}

/**
 * Файл закрытого документа (Führungszeugnis, данные GF) — только админу
 * компании, короткой ссылкой, и каждый просмотр — строка журнала (П8, ТЗ § 10).
 */
export async function openMaRestrictedFile(input: { id: string }): Promise<string> {
  const session = await getSessionContext();
  if (!hasOrgContext(session)) throw new ActionError("Unauthorized");
  const companyId = session.company?.id ?? companyIdOf(session.organization!);
  // Провайдер-наблюдатель закрыт; владелец, у которого аккаунт ещё и
  // платформенный, в своей фирме — нет (QA 29.09). База решает то же (207).
  if (session.observerMode || !(await canHandleRestricted(companyId))) throw new ActionError("maErrRestrictedAdminOnly");
  const supabase = await createClient();
  const { data: row } = await supabase
    .from("ma_documents")
    .select("id, doc_type, file_path, restricted")
    .eq("id", String(input.id ?? ""))
    .eq("organization_id", companyId)
    .maybeSingle();
  if (!row?.file_path) throw new ActionError("errRecordGone");
  // Только закрытый документ и только из папки своей компании: путь строки
  // пишет клиент, и служебный ключ не должен подписывать чужой объект.
  if (!row.restricted || !(await inCompanyFolder(companyId, row.file_path as string))) throw new ActionError("Forbidden");
  await audit(session.organization!.id, session.userId, "ma_document", row.id as string, "viewed", {
    company_id: companyId,
    doc_type: row.doc_type,
  });
  const { data, error } = await createAdminClient()
    .storage.from(STORAGE_BUCKETS.documents)
    .createSignedUrl(row.file_path as string, 60);
  if (error || !data) throw new ActionError("errFileGone");
  return data.signedUrl;
}

// ── «Не относится» ───────────────────────────────────────────────────────────

/** Отметка — на пункт списка, не на документ (П6): «в договоре с Auftraggeber этого пункта у нас нет». */
export async function setMaItemMark(input: { list_code: string; doc_type: string; instance_key?: string | null; reason?: string }) {
  const { session, companyId, orgId } = await requireMaEdit();
  const catalog = await getMaCatalog();
  const item = catalog.items.find((i) => i.list_code === input.list_code && i.doc_type === input.doc_type);
  if (!item) throw new ActionError("invalid_doc_type");
  // Закон не отмечают «не относится»: у BNetzA нужное решает вариант заявки.
  if (catalog.lists.find((l) => l.code === item.list_code)?.is_statutory) throw new ActionError("maErrMarkStatutory");
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("ma_item_marks")
    .insert({
      organization_id: companyId,
      list_code: item.list_code,
      doc_type: item.doc_type,
      instance_key: String(input.instance_key ?? "").trim() || null,
      reason: String(input.reason ?? "").trim().slice(0, 300),
    })
    .select("id")
    .single();
  if (error) throw new ActionError(explainDbError(error));
  await audit(orgId, session.userId, "ma_item_mark", data.id as string, "created", {
    company_id: companyId,
    list_code: item.list_code,
    doc_type: item.doc_type,
    instance_key: input.instance_key ?? null,
  });
  revalidateMa();
}

/** Снять отметку — строка остаётся в истории (removed_at), вернуть её нельзя. */
export async function removeMaItemMark(input: { id: string }) {
  const { session, companyId, orgId } = await requireMaEdit();
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("ma_item_marks")
    .update({ removed_at: new Date().toISOString() })
    .eq("id", String(input.id ?? ""))
    .eq("organization_id", companyId)
    .is("removed_at", null)
    .select("id, list_code, doc_type");
  if (error) throw new ActionError(explainDbError(error));
  if (!data?.length) throw new ActionError("errRecordGone");
  await audit(orgId, session.userId, "ma_item_mark", data[0].id as string, "removed", {
    company_id: companyId,
    list_code: data[0].list_code,
    doc_type: data[0].doc_type,
  });
  revalidateMa();
}

// ── Профиль фирмы ────────────────────────────────────────────────────────────

const LEGAL_FORMS: MaLegalForm[] = ["gmbh", "ug", "ag", "gmbh_co_kg", "kg", "ohg", "gbr", "ek", "einzel", "other"];

export async function saveMaProfile(input: {
  legal_form_code: string;
  hr_registered: boolean;
  hr_number: string;
  hr_court: string;
  street: string;
  postal_code: string;
  city: string;
  homepage: string;
  clients: string[];
  contact_name: string;
  contact_function: string;
  contact_phone: string;
  contact_email: string;
  betriebsnummer: string;
  steuernummer: string;
  ust_id: string;
  ihk_ident: string;
  bg_number: string;
  pq_reg_nr: string;
  pq_next_check_on: string | null;
  has_employees: string;
  legal_name?: string;
  extra_betriebsnummern?: string[];
}) {
  const { session, companyId, orgId } = await requireMaEdit();
  const extraBn = [
    ...new Set((input.extra_betriebsnummern ?? []).map((v) => String(v ?? "").replace(/\s/g, "")).filter(Boolean)),
  ];
  if (extraBn.length > 20 || extraBn.some((v) => !/^\d{8}$/.test(v))) throw new ActionError("maErrBetriebsnummer");
  const legal = String(input.legal_form_code ?? "");
  if (legal && !LEGAL_FORMS.includes(legal as MaLegalForm)) throw new ActionError("errValueUnsupported");
  const betriebsnummer = String(input.betriebsnummer ?? "").replace(/\s/g, "");
  if (betriebsnummer && !/^\d{8}$/.test(betriebsnummer)) throw new ActionError("maErrBetriebsnummer");
  const ustId = String(input.ust_id ?? "").replace(/\s/g, "").toUpperCase();
  if (ustId && !/^DE\d{9}$/.test(ustId)) throw new ActionError("maErrUstId");
  const hasEmployees = input.has_employees === "yes" || input.has_employees === "no" ? input.has_employees : null;
  const text = (v: unknown, max = 200) => String(v ?? "").trim().slice(0, max);

  const row = {
    organization_id: companyId,
    legal_form_code: legal || null,
    hr_registered: Boolean(input.hr_registered),
    hr_number: text(input.hr_number, 40),
    hr_court: text(input.hr_court, 80),
    street: text(input.street),
    postal_code: text(input.postal_code, 10),
    city: text(input.city, 80),
    homepage: text(input.homepage),
    clients: [...new Set((input.clients ?? []).map((c) => text(c, 40).toUpperCase()).filter(Boolean))],
    contact_name: text(input.contact_name),
    contact_function: text(input.contact_function),
    contact_phone: text(input.contact_phone, 40),
    contact_email: text(input.contact_email),
    betriebsnummer,
    steuernummer: text(input.steuernummer, 40),
    ust_id: ustId,
    ihk_ident: text(input.ihk_ident, 40),
    bg_number: text(input.bg_number, 40),
    pq_reg_nr: text(input.pq_reg_nr, 40),
    pq_next_check_on: dateOrNull(input.pq_next_check_on),
    has_employees: hasEmployees,
    ...(input.legal_name !== undefined ? { legal_name: text(input.legal_name) } : {}),
    ...(input.extra_betriebsnummern !== undefined ? { extra_betriebsnummern: extraBn } : {}),
  };
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("ma_company_profiles")
    .upsert(row, { onConflict: "organization_id" })
    .select("id");
  if (error) throw new ActionError(explainDbError(error));
  if (!data?.length) throw new ActionError("profile_save_denied");
  await audit(orgId, session.userId, "ma_company_profile", companyId, "saved", { company_id: companyId });
  revalidateMa();
}

const REG_STATUSES: MaRegistrationStatus[] = ["unknown", "not_submitted", "submitted", "provisional", "registered", "rejected"];

/**
 * Регистрация BNetzA. Каждая смена статуса — строка журнала
 * `ma_registration_events` (append-only, П5): «повторная подача после отказа»
 * (Vfg. 42/2026 Z. 3) видна, а не перезаписана.
 */
export async function saveMaRegistration(input: {
  bnetza_status: string;
  bnetza_applied_on: string | null;
  bnetza_stammnummer: string;
  bnetza_registered_on: string | null;
  bnetza_provisional_until: string | null;
  bnetza_note: string;
  bnetza_route: string | null;
  elster_ready: boolean;
  bnetza_customer_reported_on: string | null;
}) {
  const { session, companyId, orgId } = await requireMaEdit();
  const status = String(input.bnetza_status ?? "unknown") as MaRegistrationStatus;
  if (!REG_STATUSES.includes(status)) throw new ActionError("errValueUnsupported");
  const route = input.bnetza_route === "license" || input.bnetza_route === "documents" ? input.bnetza_route : null;
  const row = {
    organization_id: companyId,
    bnetza_status: status,
    bnetza_applied_on: dateOrNull(input.bnetza_applied_on),
    bnetza_stammnummer: String(input.bnetza_stammnummer ?? "").trim().slice(0, 60),
    bnetza_registered_on: dateOrNull(input.bnetza_registered_on),
    bnetza_provisional_until: dateOrNull(input.bnetza_provisional_until),
    bnetza_note: String(input.bnetza_note ?? "").trim().slice(0, 500),
    bnetza_route: route,
    elster_ready: Boolean(input.elster_ready),
    bnetza_customer_reported_on: dateOrNull(input.bnetza_customer_reported_on),
  };
  const supabase = await createClient();
  const { data: before } = await supabase
    .from("ma_company_profiles")
    .select("bnetza_status, bnetza_stammnummer, bnetza_applied_on, bnetza_registered_on, bnetza_provisional_until")
    .eq("organization_id", companyId)
    .maybeSingle();
  const { data, error } = await supabase
    .from("ma_company_profiles")
    .upsert(row, { onConflict: "organization_id" })
    .select("id");
  if (error) throw new ActionError(explainDbError(error));
  if (!data?.length) throw new ActionError("registration_save_denied");

  // Исправленная дата — тоже строка журнала: журнал хранится 10 лет, и прежняя
  // неверная дата не должна остаться в нём последним словом (QA 29.09).
  const changed =
    (before?.bnetza_status ?? "unknown") !== status ||
    (before?.bnetza_stammnummer ?? "") !== row.bnetza_stammnummer ||
    (before?.bnetza_applied_on ?? null) !== row.bnetza_applied_on ||
    (before?.bnetza_registered_on ?? null) !== row.bnetza_registered_on ||
    (before?.bnetza_provisional_until ?? null) !== row.bnetza_provisional_until;
  if (changed) {
    const { error: evError } = await supabase.from("ma_registration_events").insert({
      organization_id: companyId,
      status,
      happened_on:
        status === "registered" ? row.bnetza_registered_on : status === "unknown" ? null : row.bnetza_applied_on,
      stammnummer: row.bnetza_stammnummer,
      note: row.bnetza_note,
    });
    if (evError) throw new ActionError(explainDbError(evError));
  }
  // Ключ `payload.status` читает перенос 209 («сам выбрал не подавал») — не менять.
  await audit(orgId, session.userId, "ma_registration", companyId, "updated", {
    company_id: companyId,
    status,
    stammnummer: row.bnetza_stammnummer,
    route,
  });
  revalidateMa();
}

// ── Geschäftsführer ──────────────────────────────────────────────────────────

export async function saveMaDirector(input: {
  id?: string | null;
  full_name: string;
  since?: string | null;
  until?: string | null;
  fz_ordered_on?: string | null;
}) {
  const { session, companyId, orgId } = await requireMaEdit();
  const fullName = String(input.full_name ?? "").trim();
  if (fullName.length < 2) throw new ActionError("name_required");
  const since = dateOrNull(input.since);
  const until = dateOrNull(input.until);
  if (since && until && until < since) throw new ActionError("invalid_date_range");
  const row = {
    full_name: fullName.slice(0, 200),
    since,
    until,
    fz_ordered_on: dateOrNull(input.fz_ordered_on),
  };
  const supabase = await createClient();
  let id = String(input.id ?? "");
  if (id) {
    const { data, error } = await supabase
      .from("ma_directors")
      .update(row)
      .eq("id", id)
      .eq("organization_id", companyId)
      .select("id");
    if (error) throw new ActionError(explainDbError(error));
    if (!data?.length) throw new ActionError("errRecordGone");
  } else {
    const { data, error } = await supabase
      .from("ma_directors")
      .insert({ ...row, organization_id: companyId })
      .select("id")
      .single();
    if (error) throw new ActionError(explainDbError(error));
    id = data.id as string;
  }
  await audit(orgId, session.userId, "ma_director", id, input.id ? "updated" : "created", {
    company_id: companyId,
    full_name: row.full_name,
    fz_ordered_on: row.fz_ordered_on,
  });
  revalidateMa();
}

/** Удалить GF, заведённого по ошибке. С документами — нельзя: укажите «по» (история). */
export async function deleteMaDirector(input: { id: string }) {
  const { session, companyId, orgId } = await requireMaEdit();
  const supabase = await createClient();
  // Документы GF — закрытые (справки на GF, Führungszeugnis): не-админу RLS их
  // не покажет, поэтому смотрим служебным ключом (ревью 29.09).
  const { data: docs, error: docsError } = await createAdminClient()
    .from("ma_documents")
    .select("id")
    .eq("organization_id", companyId)
    .eq("instance_key", String(input.id ?? ""))
    .limit(1);
  if (docsError) throw new ActionError("errDeleteFailed");
  if (docs?.length) throw new ActionError("maErrDirectorHasDocs");
  const { data, error } = await supabase
    .from("ma_directors")
    .delete()
    .eq("id", String(input.id ?? ""))
    .eq("organization_id", companyId)
    .select("id, full_name");
  if (error) throw new ActionError(explainDbError(error, "errDeleteFailed"));
  if (!data?.length) throw new ActionError("errRecordGone");
  await audit(orgId, session.userId, "ma_director", data[0].id as string, "deleted", {
    company_id: companyId,
    full_name: data[0].full_name,
  });
  revalidateMa();
}

// ── Субподрядчики ────────────────────────────────────────────────────────────

export async function addMaSubcontractor(input: { name: string; address: string; drivers_count?: string | number | null; pq_reg_nr?: string }) {
  const { session, companyId, orgId } = await requireMaEdit();
  const name = String(input.name ?? "").trim();
  if (!name) throw new ActionError("name_required");
  const driversRaw = String(input.drivers_count ?? "").trim();
  const drivers = driversRaw === "" ? null : Number(driversRaw);
  if (drivers !== null && (!Number.isInteger(drivers) || drivers < 0 || drivers > 10000)) throw new ActionError("invalid_amount");
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("ma_subcontractors")
    .insert({
      organization_id: companyId,
      name: name.slice(0, 200),
      address: String(input.address ?? "").trim().slice(0, 300),
      drivers_count: drivers,
      pq_reg_nr: String(input.pq_reg_nr ?? "").trim().slice(0, 40),
    })
    .select("id")
    .single();
  if (error) throw new ActionError(explainDbError(error));
  await audit(orgId, session.userId, "ma_subcontractor", data.id as string, "created", { company_id: companyId, name });
  revalidatePath("/marktzugang/subcontractors");
}

/** Исправить субподрядчика: название, адрес, водители, PQ-KEP-номер (QA 29.09). */
export async function updateMaSubcontractor(input: {
  id: string;
  name: string;
  address: string;
  drivers_count?: string | number | null;
  pq_reg_nr?: string;
}) {
  const { session, companyId, orgId } = await requireMaEdit();
  const name = String(input.name ?? "").trim();
  if (!name) throw new ActionError("name_required");
  const driversRaw = String(input.drivers_count ?? "").trim();
  const drivers = driversRaw === "" ? null : Number(driversRaw);
  if (drivers !== null && (!Number.isInteger(drivers) || drivers < 0 || drivers > 10000)) throw new ActionError("invalid_amount");
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("ma_subcontractors")
    .update({
      name: name.slice(0, 200),
      address: String(input.address ?? "").trim().slice(0, 300),
      drivers_count: drivers,
      pq_reg_nr: String(input.pq_reg_nr ?? "").trim().slice(0, 40),
    })
    .eq("id", String(input.id ?? ""))
    .eq("organization_id", companyId)
    .select("id");
  if (error) throw new ActionError(explainDbError(error));
  if (!data?.length) throw new ActionError("errRecordGone");
  await audit(orgId, session.userId, "ma_subcontractor", String(input.id), "updated", { company_id: companyId, name });
  revalidatePath("/marktzugang/subcontractors");
}

/** Вернуть из архива (в архив убрали по ошибке). */
export async function restoreMaSubcontractor(input: { id: string }) {
  const { session, companyId, orgId } = await requireMaEdit();
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("ma_subcontractors")
    .update({ archived_at: null })
    .eq("id", String(input.id ?? ""))
    .eq("organization_id", companyId)
    .select("id");
  if (error) throw new ActionError(explainDbError(error));
  if (!data?.length) throw new ActionError("errRecordGone");
  await audit(orgId, session.userId, "ma_subcontractor", String(input.id), "restored", { company_id: companyId });
  revalidatePath("/marktzugang/subcontractors");
}

export async function archiveMaSubcontractor(input: { id: string }) {
  const { session, companyId, orgId } = await requireMaEdit();
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("ma_subcontractors")
    .update({ archived_at: new Date().toISOString() })
    .eq("id", String(input.id ?? ""))
    .eq("organization_id", companyId)
    .select("id");
  if (error) throw new ActionError(explainDbError(error));
  if (!data?.length) throw new ActionError("subcontractor_archive_denied");
  await audit(orgId, session.userId, "ma_subcontractor", String(input.id), "archived", { company_id: companyId });
  revalidatePath("/marktzugang/subcontractors");
}

// ── Исправление разрезки ИИ (этап 3, прогулка п. 2 и 4) ─────────────────────

type OwnFileDoc = {
  id: string;
  doc_type: string;
  file_path: string;
  file_name: string;
  batch_id: string;
  page_from: number | null;
  page_to: number | null;
  restricted: boolean;
  status: string;
};

/**
 * Документ с собственным файлом из разрезанного ИИ пакета — служебным ключом
 * после гарда (закрытый документ иначе не прочитать), с проверкой права на
 * закрытые и папки компании.
 */
async function ownFileDoc(companyId: string, id: string): Promise<OwnFileDoc> {
  const adminDb = createAdminClient();
  const { data } = await adminDb
    .from("ma_documents")
    .select("id, doc_type, file_path, file_name, batch_id, page_from, page_to, restricted, status")
    .eq("id", id)
    .eq("organization_id", companyId)
    .maybeSingle();
  if (!data?.file_path || !data.batch_id) throw new ActionError("errRecordGone");
  if (data.restricted && !(await canHandleRestricted(companyId))) throw new ActionError("maErrRestrictedAdminOnly");
  const { data: batch } = await adminDb.from("ma_upload_batches").select("result").eq("id", data.batch_id).maybeSingle();
  if (!(batch?.result as { split?: boolean } | null)?.split) throw new ActionError("maErrNotSplitDoc");
  if (!(await inOwnFolder(companyId, data.file_path as string, Boolean(data.restricted)))) throw new ActionError("Forbidden");
  return data as OwnFileDoc;
}

async function downloadPdf(path: string): Promise<PDFDocument> {
  const { data, error } = await createAdminClient().storage.from(STORAGE_BUCKETS.documents).download(path);
  if (error || !data) throw new ActionError("errFileGone");
  if (!data.type.includes("pdf")) throw new ActionError("maErrNotPdf");
  try {
    return await loadPdf(new Uint8Array(await data.arrayBuffer()));
  } catch {
    throw new ActionError("maAiPdfUnreadable");
  }
}

async function uploadPart(companyId: string, restricted: boolean, bytes: Uint8Array): Promise<string> {
  const path = `${companyId}/${restricted ? "pq-restricted" : "pq"}/${Date.now()}-${crypto.randomUUID().slice(0, 8)}-part.pdf`;
  const { error } = await createAdminClient()
    .storage.from(STORAGE_BUCKETS.documents)
    .upload(path, bytes, { contentType: "application/pdf", upsert: false });
  if (error) throw new ActionError("errSaveFailed");
  return path;
}

/**
 * «Разделить»: ИИ склеил два документа в один. Страницы с `atPage` (в файле
 * документа, с 1) уходят в новый документ того же пакета; оба — «проверить».
 */
export async function splitMaDocument(input: { id: string; atPage: number }) {
  const { session, companyId, orgId } = await requireMaEdit();
  const doc = await ownFileDoc(companyId, String(input.id ?? ""));
  const src = await downloadPdf(doc.file_path);
  const n = src.getPageCount();
  const at = Number(input.atPage);
  if (!Number.isInteger(at) || at < 2 || at > n) throw new ActionError("maErrPages");
  const adminDb = createAdminClient();
  const pathA = await uploadPart(companyId, doc.restricted, await extractPages(src, 1, at - 1));
  const pathB = await uploadPart(companyId, doc.restricted, await extractPages(src, at, n));
  const origFrom = doc.page_from;
  const { data: b, error: bErr } = await adminDb
    .from("ma_documents")
    .insert({
      organization_id: companyId,
      doc_type: doc.doc_type,
      instance_key: null,
      label: "",
      note: "",
      file_path: pathB,
      file_name: doc.file_name,
      batch_id: doc.batch_id,
      page_from: origFrom ? origFrom + at - 1 : null,
      page_to: origFrom ? origFrom + n - 1 : null,
      status: "needs_confirmation",
      created_by: session.userId,
    })
    .select("id")
    .single();
  if (bErr || !b) {
    await adminDb.storage.from(STORAGE_BUCKETS.documents).remove([pathA, pathB]);
    throw new ActionError("errSaveFailed");
  }
  const { error: aErr } = await adminDb
    .from("ma_documents")
    .update({
      file_path: pathA,
      page_to: origFrom ? origFrom + at - 2 : null,
      status: "needs_confirmation",
      confirmed_at: null,
      confirmed_by: null,
    })
    .eq("id", doc.id)
    .eq("organization_id", companyId);
  if (aErr) {
    await adminDb.from("ma_documents").delete().eq("id", b.id).select("id");
    await adminDb.storage.from(STORAGE_BUCKETS.documents).remove([pathA, pathB]);
    throw new ActionError("errSaveFailed");
  }
  await adminDb.storage.from(STORAGE_BUCKETS.documents).remove([doc.file_path]);
  await audit(orgId, session.userId, "ma_document", doc.id, "split", { company_id: companyId, at_page: at, new_id: b.id });
  revalidateMa();
  return { newId: b.id as string };
}

/**
 * «Присоединить»: ИИ разрезал один документ на два. Страницы второго
 * документа пакета дописываются к первому (в порядке страниц пакета), второй
 * удаляется; результат — «проверить».
 */
export async function mergeMaDocuments(input: { id: string; withId: string }) {
  const { session, companyId, orgId } = await requireMaEdit();
  const a = await ownFileDoc(companyId, String(input.id ?? ""));
  const b = await ownFileDoc(companyId, String(input.withId ?? ""));
  if (a.id === b.id || a.batch_id !== b.batch_id) throw new ActionError("errRecordGone");
  if (a.restricted !== b.restricted) throw new ActionError("maErrSensitivityChange");
  // Присоединение удаляет второй документ: подтверждённый — нельзя (сначала снять
  // подтверждение), чужой — только автор пакета или админ (QA этапа 3).
  if (b.status === "ok" || a.status === "ok") throw new ActionError("maErrMergeConfirmed");
  const { data: bRow } = await createAdminClient()
    .from("ma_documents")
    .select("created_by, doc_type, instance_key, issued_on, valid_until")
    .eq("id", b.id)
    .maybeSingle();
  if (bRow?.created_by !== session.userId && !(await isCompanyAdmin(companyId))) throw new ActionError("maErrDeleteOwnOnly");
  const [first, second] = (a.page_from ?? 0) <= (b.page_from ?? 0) ? [a, b] : [b, a];
  const out = await PDFDocument.create();
  for (const part of [first, second]) {
    const src = await downloadPdf(part.file_path);
    const pages = await out.copyPages(src, src.getPageIndices());
    for (const p of pages) out.addPage(p);
  }
  const adminDb = createAdminClient();
  const path = await uploadPart(companyId, a.restricted, await out.save());
  const { error } = await adminDb
    .from("ma_documents")
    .update({
      file_path: path,
      page_from: first.page_from,
      page_to: second.page_to ?? first.page_to,
      status: "needs_confirmation",
      confirmed_at: null,
      confirmed_by: null,
    })
    .eq("id", a.id)
    .eq("organization_id", companyId);
  if (error) {
    await adminDb.storage.from(STORAGE_BUCKETS.documents).remove([path]);
    throw new ActionError("errSaveFailed");
  }
  const { data: gone } = await adminDb
    .from("ma_documents")
    .delete()
    .eq("id", b.id)
    .eq("organization_id", companyId)
    .select("id");
  if (!gone?.length) throw new ActionError("errDeleteFailed");
  await adminDb.storage.from(STORAGE_BUCKETS.documents).remove([a.file_path, b.file_path]);
  await audit(orgId, session.userId, "ma_document", a.id, "merged", {
    company_id: companyId,
    merged_id: b.id,
    merged: bRow ? { doc_type: bRow.doc_type, instance_key: bRow.instance_key, issued_on: bRow.issued_on, valid_until: bRow.valid_until } : null,
  });
  revalidateMa();
}

/**
 * «Отменить пакет»: загрузили не тот PDF. Пока ни один документ пакета не
 * подтверждён, автор пакета или админ убирает его целиком — включая закрытые
 * документы, которых автор не видит (он их сам и загрузил; прогулка п. 4).
 */
export async function cancelMaBatch(input: { id: string }) {
  const { session, companyId, orgId } = await requireMaEdit();
  const adminDb = createAdminClient();
  const { data: batch } = await adminDb
    .from("ma_upload_batches")
    .select("id, file_path, created_by, discarded_at, status")
    .eq("id", String(input.id ?? ""))
    .eq("organization_id", companyId)
    .maybeSingle();
  if (!batch || batch.discarded_at) throw new ActionError("errRecordGone");
  if (batch.status === "processing") throw new ActionError("maAiBusy");
  if (batch.created_by !== session.userId && !(await isCompanyAdmin(companyId))) throw new ActionError("maErrDeleteOwnOnly");
  const { data: docs } = await adminDb
    .from("ma_documents")
    .select("id, file_path, status, restricted")
    .eq("batch_id", batch.id)
    .eq("organization_id", companyId);
  if ((docs ?? []).some((d) => d.status === "ok")) throw new ActionError("maErrBatchHasConfirmed");
  // Закрытые документы пакета удаляет их автор или тот, кому закрытое открыто;
  // провайдер в сеансе поддержки — «админ», но закрытого не видит (QA этапа 3).
  if (
    batch.created_by !== session.userId &&
    (docs ?? []).some((d) => d.restricted) &&
    !(await canHandleRestricted(companyId))
  ) {
    throw new ActionError("maErrRestrictedAdminOnly");
  }
  const paths = [
    ...new Set([...(docs ?? []).map((d) => d.file_path as string | null), batch.file_path as string | null].filter(Boolean)),
  ] as string[];
  if (docs?.length) {
    const { data: gone } = await adminDb.from("ma_documents").delete().in("id", docs.map((d) => d.id)).select("id");
    if ((gone?.length ?? 0) !== docs.length) throw new ActionError("errDeleteFailed");
  }
  await adminDb
    .from("ma_upload_batches")
    .update({ discarded_at: new Date().toISOString() })
    .eq("id", batch.id)
    .eq("organization_id", companyId);
  // Удаляем только файлы, на которые больше никто не ссылается: строку пакета
  // с путём чужого документа можно вставить через PostgREST, и без этой
  // проверки отмена такого пакета стёрла бы чужой оригинал (QA 29.09, S1).
  const safe: string[] = [];
  for (const p of paths) {
    if (!(await inCompanyFolder(companyId, p))) continue;
    if (await fileReferenced(companyId, p, batch.id as string)) continue;
    safe.push(p);
  }
  if (safe.length) await adminDb.storage.from(STORAGE_BUCKETS.documents).remove(safe);
  await audit(orgId, session.userId, "ma_upload_batch", batch.id as string, "cancelled", {
    company_id: companyId,
    documents: docs?.length ?? 0,
  });
  revalidateMa();
}

// ── Проверки (этап 4): «Не относится (причина)» и возврат ────────────────────

/**
 * Отклонить находку правила. Находку сервер ищет заново в текущем состоянии —
 * хеш параметров берётся от неё, а не от клиента: отклонить можно только то,
 * что правило действительно показывает сейчас (спек § 11.8, п. 2). Кто может —
 * решает правило (`dismiss_by`); база сверяет то же своим стражем.
 */
export async function dismissMaFinding(input: {
  rule: string;
  documentId: string | null;
  instanceKey: string | null;
  hash: string;
  reason: string;
}) {
  const { session, companyId, orgId } = await requireMaEdit();
  // Провайдер в сеансе поддержки решения фирмы не принимает.
  if (session.isPlatformAdmin && session.observerMode) throw new ActionError("maDismissSupportClosed");
  const reason = String(input.reason ?? "").trim();
  if (reason.length < 3 || reason.length > 500) throw new ActionError("maErrDismissReason");
  const state = await getMaState(companyId, todayIn(session.organization!.timezone), true);
  const f = state.findings.find(
    (x) =>
      x.rule === input.rule &&
      x.documentId === (input.documentId || null) &&
      x.instanceKey === (input.instanceKey || null) &&
      x.hash === input.hash,
  );
  if (!f) throw new ActionError("maErrFindingChanged");
  if (f.dismissal) return;
  if (f.dismissBy === "none") throw new ActionError("maErrDismissNotAllowed");
  const docRestricted = f.documentId ? state.documents.find((d) => d.id === f.documentId)?.restricted : false;
  if ((f.dismissBy === "admin" || docRestricted) && !(await canHandleRestricted(companyId))) {
    throw new ActionError("maErrDismissAdminOnly");
  }
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("ma_finding_dismissals")
    .insert({
      organization_id: companyId,
      rule_code: f.rule,
      document_id: f.documentId,
      instance_key: f.instanceKey,
      params_hash: f.hash,
      params: f.params,
      reason,
    })
    .select("id")
    .single();
  if (error) throw new ActionError(explainDbError(error));
  // Причина по закрытому документу — только в самой строке отклонения (RLS);
  // журнал читает и провайдер в сеансе поддержки (QA этапа 4).
  await audit(orgId, session.userId, "ma_finding_dismissal", data.id as string, "dismissed", {
    company_id: companyId,
    rule: f.rule,
    severity: f.severity,
    document_id: f.documentId,
    instance_key: f.instanceKey,
    ...(docRestricted ? {} : { params: f.params, reason }),
  });
  revalidateMa();
}

/** Вернуть отклонённую находку: строка отклонения остаётся (журнал), получает `revoked_at`. */
export async function revokeMaDismissal(input: { id: string }) {
  const { session, companyId, orgId } = await requireMaEdit();
  if (session.isPlatformAdmin && session.observerMode) throw new ActionError("maDismissSupportClosed");
  const supabase = await createClient();
  const { data: row } = await supabase
    .from("ma_finding_dismissals")
    .select("rule_code, document_restricted")
    .eq("id", String(input.id ?? ""))
    .eq("organization_id", companyId)
    .maybeSingle();
  if (!row) throw new ActionError("errRecordGone");
  const catalog = await getMaCatalog();
  if (
    (catalog.rules.get(row.rule_code as string)?.dismiss_by === "admin" || row.document_restricted) &&
    !(await canHandleRestricted(companyId))
  ) {
    throw new ActionError("maErrDismissAdminOnly");
  }
  const { data, error } = await supabase
    .from("ma_finding_dismissals")
    .update({ revoked_at: new Date().toISOString() })
    .eq("id", String(input.id ?? ""))
    .eq("organization_id", companyId)
    .is("revoked_at", null)
    .select("id, rule_code");
  if (error) throw new ActionError(explainDbError(error));
  if (!data?.length) throw new ActionError("errRecordGone");
  await audit(orgId, session.userId, "ma_finding_dismissal", data[0].id as string, "revoked", {
    company_id: companyId,
    rule: data[0].rule_code,
  });
  revalidateMa();
}

/**
 * Исправить распознанное: «долгов нет», «12, а не 72 сотрудника». Правила
 * читают эти поля, поэтому правка — с журналом before/after. Пустое значение
 * убирает поле (правило тогда не оценивается).
 */
export async function updateMaDocumentFacts(input: { id: string; facts: Record<string, string | boolean | number | null> }) {
  const { session, companyId, orgId } = await requireMaEdit();
  // Правка распознанного снимает находки так же, как отклонение: в сеансе
  // поддержки это решение фирмы, не провайдера (QA этапа 4).
  if (session.isPlatformAdmin && session.observerMode) throw new ActionError("maDismissSupportClosed");
  const supabase = await createClient();
  const { data: before } = await supabase
    .from("ma_documents")
    .select("id, doc_type, extracted, restricted")
    .eq("id", String(input.id ?? ""))
    .eq("organization_id", companyId)
    .maybeSingle();
  if (!before || before.restricted) throw new ActionError("errRecordGone");
  const allowed = factFieldsFor(before.doc_type as string);
  const prev = { ...((before.extracted as Record<string, unknown> | null) ?? {}) };
  const next: Record<string, unknown> = { ...prev };
  for (const key of allowed) {
    if (!(key in (input.facts ?? {}))) continue;
    const v = input.facts[key];
    if (v === null || v === "") {
      delete next[key];
      continue;
    }
    if (key === "employee_count") {
      const n = Number(v);
      if (!Number.isInteger(n) || n < 0 || n > 100000) throw new ActionError("errValueUnsupported");
      next[key] = n;
    } else if (key === "addressee_name" || key === "register_number" || key === "betriebsnummer") {
      next[key] = String(v).trim().slice(0, key === "addressee_name" ? 200 : 60);
    } else {
      if (typeof v !== "boolean") throw new ActionError("errValueUnsupported");
      next[key] = v;
    }
  }
  const changed = allowed.filter((k) => JSON.stringify(prev[k]) !== JSON.stringify(next[k]));
  if (changed.length === 0) return;
  next.checked_by_human = true;
  const { data, error } = await supabase
    .from("ma_documents")
    .update({ extracted: next })
    .eq("id", before.id)
    .eq("organization_id", companyId)
    .select("id");
  if (error) throw new ActionError(explainDbError(error));
  if (!data?.length) throw new ActionError("errNoRightsHere");
  await audit(orgId, session.userId, "ma_document", before.id as string, "facts_corrected", {
    company_id: companyId,
    before: Object.fromEntries(changed.map((k) => [k, prev[k] ?? null])),
    after: Object.fromEntries(changed.map((k) => [k, next[k] ?? null])),
  });
  revalidateMa();
}


// ── Экспорт (этап 5): оборот, численность прошлых лет, «подано» ─────────────

const EK_CATS = ["vollzeit", "teilzeit", "voruebergehend", "verliehen", "minijob", "andere", "ueberlassen", "gf"];

/** Админ головной без сеанса поддержки — оборот и ручные цифры (§ 12.6 п. 3, 10). */
async function requireMaOwner() {
  const ctx = await requireMaEdit();
  if (ctx.session.isPlatformAdmin && ctx.session.observerMode) throw new ActionError("maDismissSupportClosed");
  if (!(await canHandleRestricted(ctx.companyId))) throw new ActionError("maErrTurnoverAdminOnly");
  return ctx;
}

const money = (v: unknown): number | null => {
  const s = String(v ?? "").replace(/[\s€.]/g, "").replace(",", ".");
  if (s === "") return null;
  const n = Number(s);
  if (!Number.isFinite(n) || n < 0 || n > 1e12) throw new ActionError("errValueUnsupported");
  return Math.round(n * 100) / 100;
};

/** Оборот фирмы за год (Umsätze v1.2): общий и KEP; текущий год — «bis». */
export async function saveMaTurnover(input: { year: number; total: string; kep: string; through: string | null }) {
  const { session, companyId, orgId } = await requireMaOwner();
  const year = Number(input.year);
  const thisYear = Number(todayIn(session.organization!.timezone).slice(0, 4));
  if (!Number.isInteger(year) || year < thisYear - 2 || year > thisYear) throw new ActionError("errValueUnsupported");
  const total = money(input.total);
  const kep = money(input.kep);
  if (total !== null && kep !== null && kep > total) throw new ActionError("maErrKepAboveTotal");
  // «по дату» — у любого года: неполный прошлый год печатается «nur bis …».
  const through = dateOrNull(input.through);
  if (through && (through < `${year}-01-01` || through > `${year}-12-31`)) throw new ActionError("errValueUnsupported");
  const supabase = await createClient();
  const { data: existing } = await supabase
    .from("ma_turnover")
    .select("id")
    .eq("organization_id", companyId)
    .eq("year", year)
    .is("subcontractor_id", null)
    .maybeSingle();
  const row = { total_eur: total, kep_eur: kep, through_date: through };
  // Пустой год без прежней строки — нечего записывать.
  if (!existing && total === null && kep === null) return;
  const res = existing
    ? await supabase.from("ma_turnover").update(row).eq("id", existing.id).select("id")
    : await supabase.from("ma_turnover").insert({ organization_id: companyId, year, ...row }).select("id");
  if (res.error) throw new ActionError(explainDbError(res.error));
  if (!res.data?.length) throw new ActionError("errNoRightsHere");
  // Суммы в журнал не пишем: журнал читают шире, чем оборот (Р9).
  await audit(orgId, session.userId, "ma_turnover", res.data[0].id as string, "saved", { company_id: companyId, year });
  revalidatePath("/marktzugang/export");
}

/**
 * Численность прошлого года вручную (владелец 29.09): все категории года разом —
 * ручные цифры года заменяют посчитанные целиком. Пустые поля — удалить ручные.
 */
export async function saveMaHeadcountManual(input: { year: number; rows: { category: string; total: string; kep: string }[] }) {
  const { session, companyId, orgId } = await requireMaOwner();
  const year = Number(input.year);
  const thisYear = Number(todayIn(session.organization!.timezone).slice(0, 4));
  if (!Number.isInteger(year) || year < thisYear - 2 || year >= thisYear) throw new ActionError("errValueUnsupported");
  const parse = (v: string) => {
    const s = String(v ?? "").replace(",", ".").trim();
    if (s === "") return null;
    const n = Number(s);
    if (!Number.isFinite(n) || n < 0 || n > 100000) throw new ActionError("errValueUnsupported");
    return Math.round(n * 10) / 10;
  };
  const rows = (input.rows ?? [])
    .filter((r) => EK_CATS.includes(r.category))
    .map((r) => ({ category: r.category, total: parse(r.total), kep: parse(r.kep) }));
  const filled = rows.filter((r) => r.total !== null);
  if (filled.some((r) => r.kep !== null && r.kep > (r.total ?? 0))) throw new ActionError("maErrKepAboveTotal");
  const supabase = await createClient();
  // Сначала записать заполненное, потом убрать очищенное: сбой на середине не
  // стирает прежние цифры года.
  if (filled.length) {
    const { error } = await supabase.from("ma_headcount_manual").upsert(
      filled.map((r) => ({ organization_id: companyId, year, category: r.category, total: r.total, kep: r.kep, updated_by: session.userId })),
      { onConflict: "organization_id,year,category" },
    );
    if (error) throw new ActionError(explainDbError(error));
  }
  const cleared = EK_CATS.filter((c) => !filled.some((r) => r.category === c));
  const { data: gone, error: delError } = await supabase
    .from("ma_headcount_manual")
    .delete()
    .eq("organization_id", companyId)
    .eq("year", year)
    .in("category", cleared)
    .select("id");
  if (delError) throw new ActionError(explainDbError(delError));
  await audit(orgId, session.userId, "ma_headcount_manual", companyId, "saved", {
    company_id: companyId,
    year,
    cleared: gone?.length ?? 0,
    rows: filled,
  });
  revalidatePath("/marktzugang/export");
}

/** «Als eingereicht markieren»: какой снимок, когда и кому подан (§ 12.6 п. 12). */
export async function markMaExportSubmitted(input: { snapshotId: string; submittedOn: string; recipient: string; note: string }) {
  const { session, companyId, orgId } = await requireMaEdit();
  // Новые отметки пишут AUFTRAGGEBER; прежние значения получателя в базе — история (спек Р.5).
  const recipient = submissionRecipient(String(input.recipient ?? ""));
  const submittedOn = dateOrNull(input.submittedOn);
  if (!recipient || !submittedOn) throw new ActionError("errValueUnsupported");
  if (submittedOn > todayIn(session.organization!.timezone)) throw new ActionError("maErrIssuedFuture");
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("ma_export_submissions")
    .insert({
      organization_id: companyId,
      snapshot_id: String(input.snapshotId ?? ""),
      submitted_on: submittedOn,
      recipient,
      note: String(input.note ?? "").trim().slice(0, 500),
    })
    .select("id")
    .single();
  if (error) throw new ActionError(explainDbError(error));
  await audit(orgId, session.userId, "ma_export_submission", data.id as string, "created", {
    company_id: companyId,
    snapshot_id: input.snapshotId,
    recipient,
    submitted_on: submittedOn,
  });
  revalidatePath("/marktzugang/export");
}

/** Ошибочная отметка «подано» — отменяется с причиной, строка остаётся (QA этапа 5). */
export async function revokeMaExportSubmission(input: { id: string; reason: string }) {
  const { session, companyId, orgId } = await requireMaEdit();
  const reason = String(input.reason ?? "").trim();
  if (reason.length < 3 || reason.length > 500) throw new ActionError("maErrDismissReason");
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("ma_export_submissions")
    .update({ revoked_at: new Date().toISOString(), revoke_reason: reason })
    .eq("id", String(input.id ?? ""))
    .eq("organization_id", companyId)
    .is("revoked_at", null)
    .select("id");
  if (error) throw new ActionError(explainDbError(error));
  if (!data?.length) throw new ActionError("errRecordGone");
  await audit(orgId, session.userId, "ma_export_submission", data[0].id as string, "revoked", { company_id: companyId, reason });
  revalidatePath("/marktzugang/export");
}

