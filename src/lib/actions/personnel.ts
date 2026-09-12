// src/lib/actions/personnel.ts
"use server";

import { revalidatePath } from "next/cache";
import { ActionError } from "@/lib/actions/action-error";
import { createClient } from "@/lib/supabase/server";
import { canEditModule, getSessionContext, hasOrgContext, isAdmin } from "@/lib/auth/session";
import { recordAuditEvent } from "@/lib/audit/log";
import { STORAGE_BUCKETS } from "@/lib/storage/paths";
import { todayIn } from "@/lib/i18n/datetime";
import { renderAusweisNoticeHtml } from "@/lib/report/ausweis-notice-html";
import { assertOwned } from "./ownership";
import type { DocumentType, EmploymentType } from "@/types/database";

async function requirePersonnelAccess() {
  const session = await getSessionContext();
  if (!hasOrgContext(session)) {
    throw new ActionError("Unauthorized");
  }
  const canAccess =
    canEditModule(session, "hr") ||
    canEditModule(session, "fleet");
  if (!canAccess) throw new ActionError("Forbidden");
  return session;
}

// sick_leaves — запись только hr|scheduling (RLS "sick leaves write" в
// 032_access_levels.sql намеренно НЕ включает fleet, в отличие от
// employees/employee_documents): fleet видит, кто на больничном, но не
// оформляет его. requirePersonnelAccess() тут не подходит — пропустил бы
// fleet-редактора мимо app-гарда прямо на RLS-отказ.
async function requireSickLeaveAccess() {
  const session = await getSessionContext();
  if (!hasOrgContext(session)) {
    throw new ActionError("Unauthorized");
  }
  // Больничные закрыты для провайдера самой базой (миграция 038, ст. 9 DSGVO:
  // данные о здоровье). Проверяем и здесь, чтобы отказ пришёл объяснением, а не
  // пятисоткой из RLS: интерфейс кнопку прячет, но действие зовут и напрямую.
  if (session.isPlatformAdmin) throw new ActionError("sickProviderBlocked");
  const canAccess =
    canEditModule(session, "hr") ||
    canEditModule(session, "scheduling");
  if (!canAccess) throw new ActionError("Forbidden");
  return session;
}

export async function addEmployeeDocument(input: {
  employee_id: string;
  doc_type: DocumentType;
  provider?: string | null;
  number?: string | null;
  issued_on?: string | null;
  expires_on?: string | null;
  file_path?: string | null;
  retention_until?: string | null;
}) {
  const session = await requirePersonnelAccess();
  const supabase = await createClient();
  const orgId = session.organization!.id;
  await assertOwned(supabase, "employees", input.employee_id, orgId, "employee_not_found");

  const { data, error } = await supabase
    .from("employee_documents")
    .insert({
      organization_id: orgId,
      employee_id: input.employee_id,
      doc_type: input.doc_type,
      provider: input.provider ?? null,
      number: input.number ?? null,
      issued_on: input.issued_on ?? null,
      expires_on: input.expires_on ?? null,
      file_path: input.file_path ?? null,
      retention_until: input.retention_until ?? null,
    })
    .select("id")
    .single();
  if (error) throw new Error(error.message);

  await recordAuditEvent({
    organizationId: orgId,
    actorId: session.userId,
    entityType: "employee_document",
    entityId: data.id,
    action: "created",
    payload: { employee_id: input.employee_id, doc_type: input.doc_type },
  });
  revalidatePath(`/employees/${input.employee_id}`);
}

export async function updateEmployeeDocument(input: {
  id: string;
  employee_id: string;
  doc_type?: DocumentType;
  provider?: string | null;
  number?: string | null;
  issued_on?: string | null;
  expires_on?: string | null;
}) {
  const session = await requirePersonnelAccess();
  const supabase = await createClient();
  const orgId = session.organization!.id;
  const patch: Record<string, unknown> = {};
  if (input.doc_type !== undefined) patch.doc_type = input.doc_type;
  if (input.provider !== undefined) patch.provider = input.provider;
  if (input.number !== undefined) patch.number = input.number;
  if (input.issued_on !== undefined) patch.issued_on = input.issued_on;
  if (input.expires_on !== undefined) patch.expires_on = input.expires_on;
  const { error } = await supabase
    .from("employee_documents")
    .update(patch)
    .eq("id", input.id)
    .eq("organization_id", orgId);
  if (error) throw new Error(error.message);
  revalidatePath(`/employees/${input.employee_id}`);
}

export async function deleteEmployeeDocument(input: {
  id: string;
  employee_id: string;
}) {
  const session = await requirePersonnelAccess();
  const supabase = await createClient();
  const orgId = session.organization!.id;

  const { data: removed, error } = await supabase
    .from("employee_documents")
    .delete()
    .eq("id", input.id)
    .eq("organization_id", orgId)
    .select("id");
  if (error) throw new Error(error.message);
  // Ноль строк — отказ политики. Без проверки в журнал на десять лет уходило
  // «удалено» о строке, которая осталась.
  if (!removed?.length) throw new ActionError("errNoRightsHere");

  await recordAuditEvent({
    organizationId: orgId,
    actorId: session.userId,
    entityType: "employee_document",
    entityId: input.id,
    action: "deleted",
    payload: { employee_id: input.employee_id },
  });
  revalidatePath(`/employees/${input.employee_id}`);
}

export async function setOnboardingItem(input: {
  employee_id: string;
  item: string;
  done: boolean;
}) {
  const session = await requirePersonnelAccess();
  const supabase = await createClient();
  const orgId = session.organization!.id;

  // Пункт должен существовать, быть включённым и быть положенным должности.
  // Интерфейс это уже показывает, но действие вызывается и напрямую: без
  // проверки сюда пролезал выключенный пункт, пункт чужой должности и вовсе
  // произвольный ключ, который просто раздувал бы jsonb в карточке.
  //
  // Пункт и сотрудник независимы — раньше их читали ДВУМЯ последовательными
  // запросами, а сотрудника вдобавок читали ещё раз ниже (job_role, потом
  // отдельно onboarding). Три похода подряд на клик по галочке и давали
  // заметную задержку (11.09: 3-4 секунды до визуального отклика; полечено
  // ещё и с другой стороны — сам чек-лист теперь оптимистичный, см.
  // onboarding-checklist.tsx). Один запрос к сотруднику и параллельно к
  // пункту — 2 похода вместо 3.
  const [{ data: item }, { data: employee, error: readError }] = await Promise.all([
    supabase
      .from("onboarding_items")
      .select("responsible_member_id, roles, is_active")
      .eq("organization_id", orgId)
      .eq("key", input.item)
      .maybeSingle(),
    supabase
      .from("employees")
      .select("job_role, onboarding")
      .eq("id", input.employee_id)
      .eq("organization_id", orgId)
      .single<{ job_role: string; onboarding: Record<string, unknown> }>(),
  ]);
  if (!item || !item.is_active) throw new ActionError("onboardingUnknownItem");
  if (readError) throw new Error(readError.message);

  const roles = (item.roles as string[]) ?? [];
  if (roles.length && !roles.includes(employee.job_role)) {
    throw new ActionError("onboardingUnknownItem");
  }

  // Пункт с назначенным ответственным отмечает он сам или админ. Пункт без
  // ответственного отмечает любой, кто ведёт кадры, — так было до настраиваемого
  // списка, и у пилота ответственных ещё нет: запрети мы всем, чек-лист бы
  // встал целиком.
  const owner = (item.responsible_member_id as string | null) ?? null;
  if (!isAdmin(session) && owner && owner !== session.membership?.id) {
    throw new ActionError("onboardingOtherOwner");
  }

  // Read-modify-write on the onboarding jsonb. Two concurrent toggles on the
  // same employee can lose one update — acceptable for a few office users; if it
  // ever matters, move to a jsonb_set RPC.
  const onboarding: Record<string, unknown> = { ...(employee.onboarding ?? {}) };
  if (input.done) {
    onboarding[input.item] = new Date().toISOString();
  } else {
    delete onboarding[input.item];
  }

  const { error } = await supabase
    .from("employees")
    .update({ onboarding })
    .eq("id", input.employee_id)
    .eq("organization_id", orgId);
  if (error) throw new Error(error.message);

  revalidatePath(`/employees/${input.employee_id}`);
}

export async function setEmploymentType(input: {
  employee_id: string;
  employment_type: EmploymentType;
}) {
  const session = await requirePersonnelAccess();
  const supabase = await createClient();
  const orgId = session.organization!.id;

  const { error } = await supabase
    .from("employees")
    .update({ employment_type: input.employment_type })
    .eq("id", input.employee_id)
    .eq("organization_id", orgId);
  if (error) throw new Error(error.message);

  // Employment type feeds PQ-KEP head-counts by category — audit the change.
  await recordAuditEvent({
    organizationId: orgId,
    actorId: session.userId,
    entityType: "employee",
    entityId: input.employee_id,
    action: "employment_type_changed",
    payload: { employment_type: input.employment_type },
  });
  revalidatePath(`/employees/${input.employee_id}`);
}

export async function addSickLeave(input: {
  employee_id: string;
  starts_on: string;
  ends_on?: string | null;
  note?: string;
}) {
  const session = await requireSickLeaveAccess();
  // Порядок дат проверяем здесь, чтобы отказ пришёл объяснением: в базе тоже
  // стоит `sick_leaves_dates_order`, но его текст человеку не показать.
  if (input.ends_on && input.ends_on < input.starts_on) throw new ActionError("errDatesConflict");
  const supabase = await createClient();
  const orgId = session.organization!.id;
  await assertOwned(supabase, "employees", input.employee_id, orgId, "employee_not_found");

  const { data, error } = await supabase
    .from("sick_leaves")
    .insert({
      organization_id: orgId,
      employee_id: input.employee_id,
      starts_on: input.starts_on,
      ends_on: input.ends_on ?? null,
      note: input.note ?? "",
      created_by: session.userId,
    })
    .select("id")
    .single();
  if (error) throw new Error(error.message);

  await recordAuditEvent({
    organizationId: orgId,
    actorId: session.userId,
    entityType: "sick_leave",
    entityId: data.id,
    action: "created",
    payload: { employee_id: input.employee_id, starts_on: input.starts_on },
  });
  revalidatePath(`/employees/${input.employee_id}`);
}

/**
 * Правка дат больничного. Без неё промах в дате был неисправим: «Закончить»
 * только проставляет конец сегодняшним числом, а удалить было нечем — при том
 * что база и то и другое разрешает (прогон 11.09, обратимость).
 */
export async function setSickLeaveDates(input: {
  id: string;
  employee_id: string;
  starts_on: string;
  ends_on: string | null;
}) {
  const session = await requireSickLeaveAccess();
  if (!input.starts_on) throw new ActionError("errFieldMissing");
  if (input.ends_on && input.ends_on < input.starts_on) throw new ActionError("errDatesConflict");
  const supabase = await createClient();
  const orgId = session.organization!.id;
  const { data, error } = await supabase
    .from("sick_leaves")
    .update({ starts_on: input.starts_on, ends_on: input.ends_on })
    .eq("id", input.id)
    .eq("employee_id", input.employee_id)
    .eq("organization_id", orgId)
    .select("id");
  if (error) throw new Error(error.message);
  if (!data?.length) throw new ActionError("errNoRightsHere");
  revalidatePath(`/employees/${input.employee_id}`);
  revalidatePath("/scheduling");
}

/** Удалить больничный, заведённый по ошибке (не тому человеку, не та дата). */
export async function deleteSickLeave(input: { id: string; employee_id: string }) {
  const session = await requireSickLeaveAccess();
  const supabase = await createClient();
  const orgId = session.organization!.id;
  const { data, error } = await supabase
    .from("sick_leaves")
    .delete()
    .eq("id", input.id)
    .eq("employee_id", input.employee_id)
    .eq("organization_id", orgId)
    .select("id");
  if (error) throw new Error(error.message);
  if (!data?.length) throw new ActionError("errNoRightsHere");
  await recordAuditEvent({
    organizationId: orgId,
    actorId: session.userId,
    entityType: "sick_leave",
    entityId: input.id,
    action: "deleted",
    payload: { employee_id: input.employee_id },
  });
  revalidatePath(`/employees/${input.employee_id}`);
  revalidatePath("/scheduling");
}

export async function endSickLeave(input: {
  id: string;
  employee_id: string;
  ends_on: string;
}) {
  const session = await requireSickLeaveAccess();
  const supabase = await createClient();
  const orgId = session.organization!.id;

  // Конец раньше начала база отобьёт ограничением `sick_leaves_dates_order` —
  // сырым текстом. Говорим человеку, что именно не так, до запроса.
  const { data: current } = await supabase
    .from("sick_leaves")
    .select("starts_on")
    .eq("id", input.id)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (current && input.ends_on < (current.starts_on as string)) throw new ActionError("errDatesConflict");

  const { data: updated, error } = await supabase
    .from("sick_leaves")
    .update({ ends_on: input.ends_on })
    .eq("id", input.id)
    .eq("organization_id", orgId)
    .select("id");
  if (error) throw new Error(error.message);
  if (!updated?.length) throw new ActionError("errNoRightsHere");

  // Closing a sick leave fixes the official return-to-work date — audit it.
  await recordAuditEvent({
    organizationId: orgId,
    actorId: session.userId,
    entityType: "sick_leave",
    entityId: input.id,
    action: "ended",
    payload: { employee_id: input.employee_id, ends_on: input.ends_on },
  });
  revalidatePath(`/employees/${input.employee_id}`);
}

export async function archiveEmployee(input: {
  id: string;
  reason?: string;
  /** Дата увольнения; по умолчанию — сегодняшняя дата архивации. */
  employed_until?: string;
}) {
  const session = await requirePersonnelAccess();
  const supabase = await createClient();
  const orgId = session.organization!.id;

  // Ошибку чтения не глотаем: fallback на «сегодня» затёр бы вручную заданную дату.
  const { data: current, error: readError } = await supabase
    .from("employees")
    .select("employed_until")
    .eq("id", input.id)
    .eq("organization_id", orgId)
    .single();
  if (readError) throw new Error(readError.message);

  const { error } = await supabase
    .from("employees")
    .update({
      archived_at: new Date().toISOString(),
      archived_by: session.userId,
      archive_reason: input.reason ?? null,
      // Дата увольнения питает расчёт среднегодовой численности PQ-KEP — фиксируем
      // при архивации, но не затираем уже заполненную вручную дату.
      employed_until:
        input.employed_until ??
        current?.employed_until ??
        // В поясе фирмы: UTC до двух ночи по Берлину показывает вчера, и в
        // кадровой карточке появлялась дата увольнения задним числом.
        todayIn(session.organization!.timezone),
    })
    .eq("id", input.id)
    .eq("organization_id", orgId);
  if (error) throw new Error(error.message);

  await recordAuditEvent({
    organizationId: orgId,
    actorId: session.userId,
    entityType: "employee",
    entityId: input.id,
    action: "archived",
    payload: { reason: input.reason ?? null },
  });
  revalidatePath("/employees");
  revalidatePath(`/employees/${input.id}`);
}

export async function restoreEmployee(input: { id: string }) {
  const session = await requirePersonnelAccess();
  const supabase = await createClient();
  const orgId = session.organization!.id;

  // Восстановление = сотрудник снова в штате: очищаем дату увольнения. История
  // сложных случаев (пересечения архивации в отчётном периоде) корректируется
  // вручную через pq_headcount_overrides, а не хранением старой employed_until.
  const { error } = await supabase
    .from("employees")
    .update({ archived_at: null, archived_by: null, archive_reason: null, employed_until: null })
    .eq("id", input.id)
    .eq("organization_id", orgId);
  if (error) throw new Error(error.message);

  await recordAuditEvent({
    organizationId: orgId,
    actorId: session.userId,
    entityType: "employee",
    entityId: input.id,
    action: "restored",
    payload: {},
  });
  revalidatePath("/employees");
  revalidatePath(`/employees/${input.id}`);
}

// Журнал вручений § 2a SchwarzArbG: append-only (см. миграцию 070 — политики
// insert/select без update/delete). Каждый вызов создаёт НОВУЮ запись — повторная
// фиксация того же сотрудника добавляет вторую строку, старую не трогает.
// Гард УЖЕ, чем requirePersonnelAccess: § 2a — HR/compliance-артефакт, и RLS
// insert-политика (070) требует именно can_edit hr|compliance; fleet-редактор
// уперся бы в неё с 500 и файлом-сиротой в бакете.
export async function recordAusweisNotice(input: { employee_id: string }) {
  const session = await getSessionContext();
  if (!hasOrgContext(session)) throw new ActionError("Unauthorized");
  if (!canEditModule(session, "hr") && !canEditModule(session, "compliance")) {
    throw new ActionError("Forbidden");
  }
  const supabase = await createClient();
  const orgId = session.organization!.id;
  await assertOwned(supabase, "employees", input.employee_id, orgId, "employee_not_found");

  const { data: employee, error: employeeError } = await supabase
    .from("employees")
    .select("full_name")
    .eq("id", input.employee_id)
    .eq("organization_id", orgId)
    .single();
  if (employeeError) throw new Error(employeeError.message);

  const { data: profile } = await supabase
    .from("ma_company_profiles")
    .select("street, postal_code, city")
    .eq("organization_id", orgId)
    .maybeSingle();
  const plzCity = [profile?.postal_code, profile?.city].filter((s) => s && s.trim()).join(" ");
  const orgAddress = [profile?.street, plzCity].filter((s) => s && s.trim()).join(", ");
  const today = todayIn(session.organization!.timezone);

  const html = renderAusweisNoticeHtml({
    orgName: session.organization!.name,
    orgAddress,
    employeeName: employee.full_name,
    date: today,
    uiLocale: session.profile?.locale,
  });

  // Снапшот — доказательство того, ЧТО именно было вручено (текст на момент
  // вручения). Запись журнала без файла не создаём: ошибка загрузки — throw,
  // не молчаливое падение назад к "уведомлён без документа". Supabase Storage
  // намеренно отдаёт объекты с content-type "text/html" как "text/plain"
  // (защита от XSS через хранилище — та же защита и в облаке); карточка поэтому
  // запрашивает signed URL с download:true (см. employees/[id]/page.tsx),
  // сам заголовок content-type при аплоаде здесь роли не играет.
  const path = `${orgId}/pq-notices/${input.employee_id}/${Date.now()}-hinweis.html`;
  const blob = new Blob([html], { type: "text/html" });
  const { error: uploadError } = await supabase.storage
    .from(STORAGE_BUCKETS.documents)
    .upload(path, blob, { upsert: false });
  if (uploadError) throw new Error(uploadError.message);

  const { data: row, error } = await supabase
    .from("employee_ausweis_notices")
    .insert({
      organization_id: orgId,
      employee_id: input.employee_id,
      notified_on: today,
      notified_by: session.userId,
      file_path: path,
    })
    .select("id")
    .single();
  if (error) {
    // Best-effort уборка: снапшот без записи журнала — сирота в бакете.
    await supabase.storage.from(STORAGE_BUCKETS.documents).remove([path]).catch(() => {});
    throw new Error(error.message);
  }

  await recordAuditEvent({
    organizationId: orgId,
    actorId: session.userId,
    entityType: "employee_ausweis_notice",
    entityId: row.id,
    action: "created",
    payload: { employee_id: input.employee_id, notified_on: today },
  });
  revalidatePath(`/employees/${input.employee_id}`);
  revalidatePath("/marktzugang");
}
