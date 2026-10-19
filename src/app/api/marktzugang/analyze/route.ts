// src/app/api/marktzugang/analyze/route.ts — ИИ-распознавание пакета документов
// Marktzugang (этап 3, спек § 10): гард → квота → двойник → исходник в закрытую
// папку → модель → разрезка → записи «проверить» → исходник удаляется
// (решение владельца 29.09).
//
// Роут, а не server action: разбор 20 страниц идёт десятки секунд, а у действия
// нет своего maxDuration. Клиенту — только коды; текст ошибок модели — в лог.
import { createHash } from "node:crypto";
import { companyIdOf } from "@/lib/auth/active-org";
import { canEditModule, canWrite, editRefusalCode, getSessionContext, hasAiAccess, hasAiConsent, hasOrgContext } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { aiOrgStatus } from "@/lib/ai/client";
import { getUsageStatus } from "@/lib/ai/usage-server";
import { usageStatus } from "@/lib/ai/usage";
import { logAiUsage } from "@/lib/ai/usage-log";
import { recordAuditEvent } from "@/lib/audit/log";
import { todayIn } from "@/lib/i18n/datetime";
import { isOwnedObjectPath } from "@/lib/storage/owned-path";
import { getMaCatalog, readSites } from "@/lib/marktzugang/query";
import {
  BATCH_STALE_MS,
  MAX_PAGES,
  MIN_CONFIDENCE,
  UNKNOWN_TYPE,
  docTypeForCompany,
  insurerMatchIsExact,
  matchDirectorName,
  matchGemeinde,
  matchInsurerName,
  recognitionBucket,
  successorInsurer,
  type RecognitionBucket,
} from "@/lib/marktzugang/recognition";
import { extractPages, loadPdf, MA_MODEL_STRONG, pdfPageCount, recognizePackage } from "@/lib/marktzugang/recognize-server";
import type { HealthInsurer } from "@/types/database";

export const maxDuration = 300;
/**
 * Модели — не больше 230 с: остальное на скачивание, разрезку и запись, чтобы
 * функция закончилась сама и пакет получил «сбой», а не завис в «обработке».
 */
const RECOGNITION_BUDGET_MS = 230_000;

const BUCKET = "documents";

const fail = (error: string, status: number, extra: Record<string, unknown> = {}) =>
  Response.json({ error, ...extra }, { status });

function partPath(companyId: string, restricted: boolean, ext: string): string {
  return `${companyId}/${restricted ? "pq-restricted" : "pq"}/${Date.now()}-${crypto.randomUUID().slice(0, 8)}-doc.${ext}`;
}

export async function POST(req: Request) {
  const startedAt = Date.now();
  const session = await getSessionContext();
  if (!hasOrgContext(session)) return fail("Unauthorized", 401);
  // Провайдер в сеансе поддержки: расход ИИ клиента и закрытые документы,
  // которых он сам не увидит, — распознавание закрыто (прогулка этапа 3, п. 14).
  if (session.isPlatformAdmin && session.observerMode) return fail("maAiSupportClosed", 403);
  if (!canEditModule(session, "marktzugang")) return fail(editRefusalCode(session, canWrite(session) ? "Forbidden" : "subscription_read_only"), 403);
  if (!hasAiAccess(session)) return fail("maAiNoAccess", 403);
  const companyId = session.company?.id ?? companyIdOf(session.organization!);
  const orgId = session.organization!.id;
  const today = todayIn(session.organization!.timezone);

  const supabase = await createClient();
  const { data: editIds } = await supabase.rpc("ma_edit_company_ids");
  if (!((editIds as string[] | null) ?? []).includes(companyId)) return fail("Forbidden", 403);

  // Выключатель фирмы (216) — раньше квоты: выключенный ИИ не «закончился».
  const aiStatus = await aiOrgStatus(orgId);
  if (aiStatus === "off") return fail("aiDisabledByOrg", 403);
  if (aiStatus !== "ready") return fail("maAiNotConfigured", 503);
  // Согласие самого человека (272), после выключателя фирмы (/qa 19.10): страницы пакета
  // уходят провайдеру только после него.
  if (!hasAiConsent(session)) return fail("aiConsentRequired", 403);
  let usage;
  try {
    usage = await getUsageStatus(orgId);
  } catch {
    return fail("maAiNotConfigured", 503);
  }
  if (usage.status === "blocked") return fail("maAiReasonLimit", 429);

  let body: { path?: unknown; name?: unknown; retryBatchId?: unknown };
  try {
    body = await req.json();
  } catch {
    return fail("error", 400);
  }
  let admin;
  try {
    admin = createAdminClient();
  } catch {
    return fail("serviceKeyMissing", 503);
  }

  // ── Исходник: новый файл или повтор упавшего/зависшего пакета ──
  let path: string;
  let fileName: string;
  let batchId: string | null = null;
  if (typeof body.retryBatchId === "string") {
    // Переход в «обработку» — условным update: два «Повторить» подряд не
    // запустят две обработки (прогулка, п. 8).
    const staleBefore = new Date(Date.now() - BATCH_STALE_MS).toISOString();
    const { data: claimed } = await admin
      .from("ma_upload_batches")
      .update({ status: "processing", result: {} })
      .eq("id", body.retryBatchId)
      .eq("organization_id", companyId)
      .is("discarded_at", null)
      .not("file_path", "is", null)
      .or(`status.eq.failed,and(status.eq.processing,updated_at.lt.${staleBefore})`)
      .select("id, file_path, file_name, created_by");
    const b = claimed?.[0];
    if (!b) return fail("maAiBusy", 409);
    // Подтверждённое в пакете уже есть — повтор удалил бы его исходник.
    const { data: okDocs } = await admin.from("ma_documents").select("id").eq("batch_id", b.id).eq("status", "ok").limit(1);
    if (okDocs?.length) {
      await admin.from("ma_upload_batches").update({ status: "failed" }).eq("id", b.id);
      return fail("maErrBatchHasConfirmed", 409);
    }
    path = b.file_path as string;
    fileName = b.file_name as string;
    batchId = b.id as string;
    // Путь из строки — только исходник пакета в закрытой папке своей компании:
    // служебным ключом этот файл читают, режут и удаляют (QA этапа 3).
    if (!isCompanyFile(path, companyId) || !path.startsWith(`${companyId}/pq-restricted/`) || !path.includes("-package.")) {
      await admin.from("ma_upload_batches").update({ status: "failed" }).eq("id", batchId);
      return fail("Forbidden", 403);
    }
    // Повтор начинается с чистого листа: неподтверждённые куски прошлой попытки убираются.
    const { data: old } = await admin
      .from("ma_documents")
      .select("id, file_path")
      .eq("batch_id", batchId)
      .eq("status", "needs_confirmation");
    if (old?.length) {
      await admin.from("ma_documents").delete().in("id", old.map((d) => d.id));
      const files = old
        .map((d) => d.file_path as string | null)
        .filter((p): p is string => Boolean(p) && p !== path && isCompanyFile(p as string, companyId));
      if (files.length) await admin.storage.from(BUCKET).remove(files);
    }
  } else {
    const folder = `${companyId}/pq/`;
    if (typeof body.path !== "string" || !isOwnedObjectPath(body.path, folder)) return fail("Forbidden", 403);
    const [pb, pd] = await Promise.all([
      admin.from("ma_upload_batches").select("id").eq("organization_id", companyId).eq("file_path", body.path).limit(1),
      admin.from("ma_documents").select("id").eq("organization_id", companyId).eq("file_path", body.path).limit(1),
    ]);
    if (pb.data?.length || pd.data?.length) return fail("Forbidden", 403);
    path = body.path;
    fileName = String(body.name ?? "").replace(/[\u0000-\u001f\u007f/\\]/g, "_").trim().slice(0, 200);
  }

  const { data: blob, error: dlError } = await admin.storage.from(BUCKET).download(path);
  if (dlError || !blob) {
    if (batchId) await admin.from("ma_upload_batches").update({ status: "failed", result: { error: "file_gone" } }).eq("id", batchId);
    return fail("errFileGone", 404);
  }
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const contentType = blob.type || "application/pdf";
  const isPdf = contentType.includes("pdf");
  const dropNew = async () => {
    if (!batchId) await admin.storage.from(BUCKET).remove([path]);
  };
  if (!isPdf && !contentType.includes("jpeg")) {
    await dropNew();
    return fail("docFileUnsupported", 415);
  }
  const pageCount = isPdf ? await pdfPageCount(bytes) : 1;
  if (pageCount === null) {
    await dropNew();
    return fail("maAiPdfUnreadable", 422);
  }
  if (pageCount > MAX_PAGES) {
    await dropNew();
    return fail("maAiTooManyPages", 413, { max: MAX_PAGES });
  }

  if (!batchId) {
    const hash = createHash("sha256").update(bytes).digest("hex");
    const { data: dup } = await admin
      .from("ma_upload_batches")
      .select("id")
      .eq("organization_id", companyId)
      .eq("file_hash", hash)
      .is("discarded_at", null)
      .maybeSingle();
    if (dup) {
      await dropNew();
      return fail("maErrDuplicateFile", 409, { batchId: dup.id });
    }
    // Исходник сразу — в закрытую папку: в пакете могут быть Führungszeugnis и
    // справки на GF, а `pq/` читают все с правом на реестр (прогулка, п. 5).
    const hidden = `${companyId}/pq-restricted/${Date.now()}-${crypto.randomUUID().slice(0, 8)}-package.${isPdf ? "pdf" : "jpg"}`;
    const { error: mvError } = await admin.storage.from(BUCKET).move(path, hidden);
    if (mvError) {
      await dropNew();
      return fail("errUploadFailed", 500);
    }
    path = hidden;
    const { data: batch, error: bErr } = await admin
      .from("ma_upload_batches")
      .insert({
        organization_id: companyId,
        file_path: path,
        file_name: fileName,
        file_hash: hash,
        pages: pageCount,
        status: "processing",
        created_by: session.userId,
      })
      .select("id")
      .single();
    if (bErr || !batch) {
      await admin.storage.from(BUCKET).remove([path]);
      return fail(bErr?.code === "23505" ? "maErrDuplicateFile" : "errSaveFailed", bErr?.code === "23505" ? 409 : 500);
    }
    batchId = batch.id as string;
  }

  const markFailed = async (code: string) => {
    await admin
      .from("ma_upload_batches")
      .update({ status: "failed", result: { error: code } })
      .eq("id", batchId as string)
      .eq("organization_id", companyId);
  };

  // ── Модель ──
  const catalog = await getMaCatalog();
  const { data: ruleRow } = await admin.from("ma_rules").select("params, enabled").eq("code", "R-G2").maybeSingle();
  const ruleMin = (ruleRow?.params as { min_confidence?: unknown } | null)?.min_confidence;
  const minConfidence = ruleRow?.enabled && typeof ruleMin === "number" ? ruleMin : MIN_CONFIDENCE;
  // Учёт — по каждому вызову: оплаченное до сбоя тоже идёт в лимит фирмы.
  const spent = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0 };
  let spentModel = "";
  const bill = async () => {
    if (!spentModel) return;
    logAiUsage({ feature: "marktzugang", model: spentModel, ...spent });
    const { error: rpcError } = await supabase.rpc("increment_ai_usage", {
      org_id: orgId,
      in_tokens: spent.inputTokens,
      out_tokens: spent.outputTokens,
      feature: "marktzugang",
      model: spentModel,
      cache_read_tokens: spent.cacheReadTokens,
      cache_creation_tokens: spent.cacheCreationTokens,
    });
    if (rpcError) console.error("increment_ai_usage failed:", rpcError.message);
  };
  let result;
  try {
    result = await recognizePackage({
      deadline: startedAt + RECOGNITION_BUDGET_MS,
      onUsage: (model, u) => {
        if (model === MA_MODEL_STRONG || !spentModel) spentModel = model;
        spent.inputTokens += u.inputTokens;
        spent.outputTokens += u.outputTokens;
        spent.cacheReadTokens += u.cacheReadTokens;
        spent.cacheCreationTokens += u.cacheCreationTokens;
      },
      organizationId: orgId,
      bytes,
      contentType,
      pageCount,
      types: [...catalog.docTypes.values()],
      today,
      minConfidence,
    });
  } catch (e) {
    console.error("[marktzugang/analyze] model failed:", e);
    await bill();
    const timeout = e instanceof Error && e.message === "timeout";
    await markFailed(timeout ? "too_long" : "model_failed");
    return fail(timeout ? "maAiTooLong" : "maAiFailed", 502, { batchId });
  }
  await bill();

  const insurers = [...catalog.insurers.values()] as HealthInsurer[];
  const [{ data: directors }, gemeinden, { data: profileRow }] = await Promise.all([
    admin.from("ma_directors").select("id, full_name").eq("organization_id", companyId),
    readSites(companyId, true),
    admin.from("ma_company_profiles").select("legal_form_code").eq("organization_id", companyId).maybeSingle(),
  ]);
  const legalFormCode = (profileRow?.legal_form_code as string | null | undefined) ?? null;

  // ── Разрезка и записи ──
  const created: { id: string; path: string }[] = [];
  const buckets: Record<RecognitionBucket, number> = { ok: 0, check: 0, unknown: 0 };
  let restrictedCount = 0;
  try {
    const src = isPdf && result.docs.length > 1 ? await loadPdf(bytes) : null;
    if (src?.isEncrypted) throw new Error("encrypted");
    const base = (fileName || "dokument").replace(/\.(pdf|jpe?g)$/i, "");
    for (const d of result.docs) {
      // У ИП справка «на владельца» — справка фирмы, а не «на представителя».
      const docType = docTypeForCompany(d.docType, legalFormCode);
      const type = docType === UNKNOWN_TYPE ? undefined : catalog.docTypes.get(docType);
      const restricted = type?.sensitivity === "high";
      if (restricted) restrictedCount++;
      let instanceKey: string | null = null;
      let exact = true;
      if (type?.instance_kind === "insurer") {
        const text = d.fields.insurer_name ?? d.issuerName;
        const code = matchInsurerName(text, insurers);
        exact = code !== null && insurerMatchIsExact(text, code, insurers);
        instanceKey = code ? successorInsurer(code, catalog.insurers, d.issuedOn ?? today) : null;
      } else if (type?.instance_kind === "director") {
        instanceKey = matchDirectorName(d.fields.person_name, (directors ?? []) as { id: string; full_name: string }[]);
      } else if (type?.instance_kind === "gemeinde") {
        const g = matchGemeinde(d.gemeinde, gemeinden);
        instanceKey = g.key;
        exact = g.exact;
      }
      const resolved = !type || type.instance_kind === "none" || (instanceKey !== null && exact);
      const bucket = recognitionBucket({ ...d, docType }, type, resolved, minConfidence);
      buckets[bucket]++;

      // Документ на весь файл — оригинал как есть: пересборка pdf-lib испортила
      // бы электронную подпись («nur gültig im Original», прогулка п. 12).
      const whole = !src || (d.pageFrom === 1 && d.pageTo === pageCount);
      const partBytes = whole ? bytes : await extractPages(src, d.pageFrom, d.pageTo);
      const suffix = !whole ? ` (S. ${d.pageFrom}${d.pageTo !== d.pageFrom ? `-${d.pageTo}` : ""})` : "";
      const ext = isPdf ? "pdf" : "jpg";
      const target = partPath(companyId, restricted, ext);
      const up = await admin.storage
        .from(BUCKET)
        .upload(target, partBytes, { contentType: isPdf ? "application/pdf" : "image/jpeg", upsert: false });
      if (up.error) throw new Error(`upload: ${up.error.message}`);

      // Служебным ключом после гарда: закрытый документ из пакета не-админа
      // ложится закрытым (загрузивший его больше не видит; спек § 10).
      const { data: row, error: insErr } = await admin
        .from("ma_documents")
        .insert({
          organization_id: companyId,
          doc_type: type?.code ?? "OTHER",
          instance_key: instanceKey,
          label: "",
          issued_on: d.issuedOn,
          valid_until: d.validUntil,
          note: "",
          file_path: target,
          file_name: `${base}${suffix}.${ext}`,
          batch_id: batchId,
          page_from: pageCount > 1 ? d.pageFrom : null,
          page_to: pageCount > 1 ? d.pageTo : null,
          issuer_name: d.issuerName,
          extracted: {
            // Закрытый тип — без содержания: «есть записи» у Führungszeugnis уже
            // и есть сведения о судимости (ст. 10 DSGVO; спек § 10, QA этапа 3).
            ...(restricted ? (d.fields.signed !== undefined ? { signed: d.fields.signed } : {}) : d.fields),
            ...(d.gemeinde && !restricted ? { gemeinde: d.gemeinde } : {}),
            recognized_type: d.docType,
            model: result.model,
            bucket,
          },
          confidence: d.confidence,
          status: "needs_confirmation",
          created_by: session.userId,
        })
        .select("id")
        .single();
      if (insErr || !row) {
        await admin.storage.from(BUCKET).remove([target]);
        throw new Error(`insert: ${insErr?.message}`);
      }
      created.push({ id: row.id as string, path: target });
    }
  } catch (e) {
    console.error("[marktzugang/analyze] split/insert failed:", e);
    // Откат: ни полупакета, ни файлов-сирот; исходник остаётся для «Повторить».
    if (created.length) {
      await admin.from("ma_documents").delete().in("id", created.map((c) => c.id));
      await admin.storage.from(BUCKET).remove(created.map((c) => c.path));
    }
    const encrypted = e instanceof Error && e.message === "encrypted";
    await markFailed(encrypted ? "pdf_encrypted" : "split_failed");
    return fail(encrypted ? "maAiPdfEncrypted" : "maAiFailed", encrypted ? 422 : 500, { batchId });
  }

  // Порядок: документы записаны → пакет «готов» без исходника → исходник удалён.
  const summary = {
    split: true,
    total: result.docs.length,
    ...buckets,
    restricted: restrictedCount,
    model: result.model,
    pages: pageCount,
  };
  const { error: doneError } = await admin
    .from("ma_upload_batches")
    .update({ status: "done", result: summary, file_path: null })
    .eq("id", batchId)
    .eq("organization_id", companyId);
  if (doneError) {
    // Документы уже записаны; пакет закрываем без удаления исходника —
    // потерять и исходник, и статус хуже, чем оставить файл в закрытой папке.
    console.error("[marktzugang/analyze] batch done update failed:", doneError.message);
    // Документы всё равно со своими файлами — пакет остаётся «разрезанным».
    await admin.from("ma_upload_batches").update({ status: "done", result: summary }).eq("id", batchId);
  } else {
    await admin.storage.from(BUCKET).remove([path]);
  }


  await recordAuditEvent({
    organizationId: orgId,
    actorId: session.userId,
    entityType: "ma_upload_batch",
    entityId: batchId,
    action: "recognized",
    payload: { company_id: companyId, ...summary },
  });

  return Response.json({
    batchId,
    ...summary,
    usage: { count: usage.count + 1, limit: usage.limit, status: usageStatus(usage.count + 1, usage.limit) },
  });
}

/** Файл реестра своей компании (`pq/` или `pq-restricted/`), без обходов пути. */
function isCompanyFile(path: string, companyId: string): boolean {
  return !path.includes("..") && (path.startsWith(`${companyId}/pq/`) || path.startsWith(`${companyId}/pq-restricted/`));
}
