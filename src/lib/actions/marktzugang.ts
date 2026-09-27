// src/lib/actions/marktzugang.ts
"use server";

import { revalidatePath } from "next/cache";
import { ActionError } from "@/lib/actions/action-error";
import { explainDbError } from "@/lib/actions/explain-error";
import { createClient } from "@/lib/supabase/server";
import { assertCanWrite, canEditModule, getSessionContext, hasOrgContext, isAdmin } from "@/lib/auth/session";
import { recordAuditEvent } from "@/lib/audit/log";
import { STORAGE_BUCKETS } from "@/lib/storage/paths";
import { assertUploadedObject, cleanFileName, removeUploadedObject } from "@/lib/storage/uploaded-object-server";
import { todayIn } from "@/lib/i18n/datetime";
import { UNTIL_EXPIRY_TYPES } from "@/lib/marktzugang/nachweise";
import { MA_DOCUMENT_TYPES } from "@/types/database";
import type {  MaRegistrationStatus, ActiveMaDocumentType } from "@/types/database";

async function requireComplianceAccess() {
  const session = await getSessionContext();
  if (!hasOrgContext(session)) {
    throw new ActionError("Unauthorized");
  }
  // Порядок проверок задаёт текст отказа (образец — requireAdmin в
  // responsibilities.ts). canEditModule = право на модуль И подписка разом: в
  // режиме только-чтения он отвечал администратору «обратись к администратору».
  // Поэтому сначала право на модуль без биллинга → «нет прав»; потом подписка →
  // «только чтение» (SubscriptionReadOnlyError, код subscription_read_only);
  // canEditModule последним — он же закрывает наблюдателя платформы без сессии
  // поддержки.
  const hasEditRight = isAdmin(session) || session.membership?.module_access?.compliance === "edit";
  if (!hasEditRight) throw new ActionError("Forbidden");
  assertCanWrite(session);
  if (!canEditModule(session, "compliance")) throw new ActionError("Forbidden");
  return session;
}

export async function saveMaProfile(input: {
  legal_form: string;
  hr_registered: boolean;
  hr_number: string;
  hr_court: string;
  street: string;
  postal_code: string;
  city: string;
  homepage: string;
  branches: { street: string; postal_code: string; city: string }[];
  clients: string[];
  contact_name: string;
  contact_function: string;
  contact_phone: string;
  contact_email: string;
}) {
  const session = await requireComplianceAccess();
  const supabase = await createClient();
  const orgId = session.organization!.id;

  // organization_id ПОСЛЕ спреда: аргументы server action приходят с клиента,
  // подсунутый input.organization_id не должен перекрыть пин организации.
  // .select("id") подтверждает, что запись реально прошла — RLS-промах отдаёт
  // ноль строк без ошибки (грабли «тихий отказ»).
  const { data, error } = await supabase
    .from("ma_company_profiles")
    .upsert({ ...input, organization_id: orgId }, { onConflict: "organization_id" })
    .select("id");
  if (error) throw new ActionError(explainDbError(error));
  if (!data?.length) throw new ActionError("profile_save_denied");

  await recordAuditEvent({
    organizationId: orgId,
    actorId: session.userId,
    entityType: "ma_company_profile",
    entityId: orgId,
    action: "saved",
    payload: {},
  });
  revalidatePath("/marktzugang");
  revalidatePath("/marktzugang/profile");
}

export async function saveMaRegistration(input: {
  bnetza_status: MaRegistrationStatus;
  bnetza_applied_on: string | null;
  bnetza_stammnummer: string;
  bnetza_registered_on: string | null;
  bnetza_provisional_until: string | null;
  bnetza_note: string;
}) {
  const session = await requireComplianceAccess();

  // Статус "provisional" без даты окончания — тихий отказ (см. AGENTS.md, раздел
  // «Грабли»): computeReadiness засчитал бы пункт как пройденный, хотя срока в
  // данных нет. Форма дублирует это через required на bnetza_provisional_until
  // (RegistrationStatusFields), но экшен — последняя линия защиты.
  if (input.bnetza_status === "provisional" && !input.bnetza_provisional_until) {
    throw new ActionError("provisional_until_required");
  }

  const supabase = await createClient();
  const orgId = session.organization!.id;

  // upsert по organization_id: профиль 1:1 с организацией, строки может ещё не быть.
  // organization_id ПОСЛЕ спреда: аргументы server action приходят с клиента,
  // подсунутый input.organization_id не должен перекрыть пин организации.
  // .select("id") подтверждает, что запись реально прошла — RLS-промах отдаёт
  // ноль строк без ошибки (грабли «тихий отказ»).
  const { data, error } = await supabase
    .from("ma_company_profiles")
    .upsert({ ...input, organization_id: orgId }, { onConflict: "organization_id" })
    .select("id");
  if (error) throw new ActionError(explainDbError(error));
  if (!data?.length) throw new ActionError("registration_save_denied");

  await recordAuditEvent({
    organizationId: orgId,
    actorId: session.userId,
    entityType: "ma_registration",
    entityId: orgId,
    action: "updated",
    payload: { status: input.bnetza_status, stammnummer: input.bnetza_stammnummer },
  });
  revalidatePath("/marktzugang");
  revalidatePath("/marktzugang/profile");
  revalidatePath("/reminders");
}

export async function addMaSubcontractor(input: { name: string; address: string }) {
  const session = await requireComplianceAccess();
  const supabase = await createClient();
  const orgId = session.organization!.id;
  if (!input.name.trim()) throw new ActionError("name_required");

  const { data, error } = await supabase
    .from("ma_subcontractors")
    .insert({
      organization_id: orgId,
      name: input.name.trim(),
      address: input.address.trim(),
    })
    .select("id")
    .single();
  if (error) throw new ActionError(explainDbError(error));

  await recordAuditEvent({
    organizationId: orgId,
    actorId: session.userId,
    entityType: "ma_subcontractor",
    entityId: data.id,
    action: "created",
    payload: { name: input.name.trim() },
  });
  revalidatePath("/marktzugang/subcontractors");
}

export async function archiveMaSubcontractor(input: { id: string }) {
  const session = await requireComplianceAccess();
  const supabase = await createClient();
  const orgId = session.organization!.id;

  // .select("id") подтверждает, что строка реально обновилась — RLS-промах
  // отдаёт ноль строк без ошибки (грабли «тихий отказ»).
  const { data, error } = await supabase
    .from("ma_subcontractors")
    .update({ archived_at: new Date().toISOString() })
    .eq("id", input.id)
    .eq("organization_id", orgId)
    .select("id");
  if (error) throw new ActionError(explainDbError(error));
  if (!data?.length) throw new ActionError("subcontractor_archive_denied");

  await recordAuditEvent({
    organizationId: orgId,
    actorId: session.userId,
    entityType: "ma_subcontractor",
    entityId: input.id,
    action: "archived",
    payload: {},
  });
  revalidatePath("/marktzugang/subcontractors");
}

// ——— Marktzugang: документы листа заказчика (32 позиции, 137) ———

export async function addMaDocument(formData: FormData) {
  const session = await requireComplianceAccess();
  const supabase = await createClient();
  const orgId = session.organization!.id;

  const docType = String(formData.get("doc_type") ?? "") as ActiveMaDocumentType;
  if (!MA_DOCUMENT_TYPES.includes(docType)) throw new ActionError("invalid_doc_type");
  const issuedOn = String(formData.get("issued_on") ?? "").trim();
  if (!issuedOn) throw new ActionError("issued_on_required");
  const validUntil = String(formData.get("valid_until") ?? "").trim() || null;
  const note = String(formData.get("note") ?? "").trim();

  // Лицензии, страховки, PQ — until_expiry: без даты окончания цикл истечения
  // молча отключился бы (см. nachweisStatus/AGENTS.md «Грабли»). Форма дублирует
  // это через required на клиенте (NachweisCard); экшен — последняя линия защиты.
  if (UNTIL_EXPIRY_TYPES.includes(docType) && !validUntil) throw new ActionError("valid_until_required");

  // Файл уже в бакете: браузер кладёт его сам (`direct-upload.ts`) — у server
  // action лимит тела 2 МБ, а скан PDF тяжелее. Путь — только в папке
  // `<org>/pq/` своей организации (RLS storage.objects авторизует по первому
  // сегменту), и объект обязан быть на месте. Проверяем ДО insert, а путь
  // пишем В ТУ ЖЕ строку: запись без файла, которую реестр засчитал бы как
  // предъявленный документ, при сбое не появляется (раньше файл привязывался
  // вторым запросом, и его отказ оставлял «документ» без файла).
  const filePath = String(formData.get("file_path") ?? "").trim() || null;
  if (filePath) await assertUploadedObject(filePath, `${orgId}/pq/`);
  // file_name хранит исходное имя: в пути кириллица и умляуты уже превращены в
  // подчёркивания, а скачивать пользователь должен под человеческим именем.
  const fileName = filePath ? cleanFileName(formData.get("file_name")) || null : null;

  const { data: row, error } = await supabase
    .from("ma_documents")
    .insert({
      organization_id: orgId,
      doc_type: docType,
      label: "",
      issued_on: issuedOn,
      valid_until: validUntil,
      note,
      file_path: filePath,
      file_name: fileName,
      created_by: session.userId,
    })
    .select("id")
    .single();
  if (error) {
    if (filePath) await removeUploadedObject(filePath);
    throw new ActionError(explainDbError(error));
  }

  await recordAuditEvent({
    organizationId: orgId,
    actorId: session.userId,
    entityType: "ma_document",
    entityId: row.id,
    action: "created",
    payload: { doc_type: docType, issued_on: issuedOn },
  });
  revalidatePath("/marktzugang/documents");
  revalidatePath("/marktzugang");
  revalidatePath("/reminders");
}

/**
 * «gibts nicht» на листе: позиции у фирмы нет (Gefahrgut, Beteiligungen, EU-Lizenz…).
 * Запись, а не флаг: видно, когда и кто так решил. issued_on = день отметки,
 * поэтому в сортировке issued_on desc отметка стоит выше документа с более
 * ранней датой выдачи; появившийся позже документ (created_at позже) всё равно
 * становится свежайшей записью — это правило latestByType, не сортировки.
 */
export async function markMaNotApplicable(formData: FormData) {
  const session = await requireComplianceAccess();
  const supabase = await createClient();
  const orgId = session.organization!.id;

  const docType = String(formData.get("doc_type") ?? "") as ActiveMaDocumentType;
  if (!MA_DOCUMENT_TYPES.includes(docType)) throw new ActionError("invalid_doc_type");
  const note = String(formData.get("note") ?? "").trim();

  const { data: row, error } = await supabase
    .from("ma_documents")
    .insert({
      organization_id: orgId,
      doc_type: docType,
      state: "not_applicable",
      label: "",
      issued_on: todayIn(session.organization!.timezone),
      valid_until: null,
      note,
      created_by: session.userId,
    })
    .select("id")
    .single();
  if (error) throw new ActionError(explainDbError(error));

  await recordAuditEvent({
    organizationId: orgId,
    actorId: session.userId,
    entityType: "ma_document",
    entityId: row.id,
    action: "created",
    payload: { doc_type: docType, state: "not_applicable" },
  });
  revalidatePath("/marktzugang/documents");
  revalidatePath("/marktzugang");
  revalidatePath("/reminders");
}

// Удаление — только admin (ошибочная запись, в т.ч. свежайшая); история по
// умолчанию не удаляется. Подписка проверена в requireComplianceAccess.
export async function deleteMaDocument(input: { id: string }) {
  const session = await requireComplianceAccess();
  if (!isAdmin(session)) throw new ActionError("Forbidden");
  const supabase = await createClient();
  const orgId = session.organization!.id;

  const { data: row, error: readError } = await supabase
    .from("ma_documents")
    .select("file_path, doc_type")
    .eq("id", input.id)
    .eq("organization_id", orgId)
    .single();
  // .single() без строки — PGRST116: запись уже удалена или чужая → «записи больше нет».
  if (readError) throw new ActionError(explainDbError(readError, "errRecordGone"));

  if (row.file_path) {
    // remove при RLS-отказе молча отдаёт пустой data (грабли «0 строк без ошибки»)
    // — проверяем и error, и что файл реально ушёл.
    const { data: removed, error: removeError } = await supabase.storage
      .from(STORAGE_BUCKETS.documents)
      .remove([row.file_path]);
    if (removeError) throw new ActionError(explainDbError(removeError, "errDeleteFailed"));
    if (!removed?.length) throw new ActionError("file_delete_denied");
  }
  // .select("id") подтверждает, что строка действительно удалена (RLS-промах
  // даёт 0 строк без ошибки) — иначе audit-событие лгало бы.
  const { data: deleted, error } = await supabase
    .from("ma_documents")
    .delete()
    .eq("id", input.id)
    .eq("organization_id", orgId)
    .select("id");
  if (error) throw new ActionError(explainDbError(error, "errDeleteFailed"));
  if (!deleted?.length) throw new ActionError("delete_denied");

  await recordAuditEvent({
    organizationId: orgId,
    actorId: session.userId,
    entityType: "ma_document",
    entityId: input.id,
    action: "deleted",
    payload: { doc_type: row.doc_type },
  });
  revalidatePath("/marktzugang/documents");
  revalidatePath("/marktzugang");
  revalidatePath("/reminders");
}
