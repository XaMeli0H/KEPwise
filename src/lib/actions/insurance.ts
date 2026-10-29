// src/lib/actions/insurance.ts — реестр страховок фирмы.
"use server";

import { revalidatePath } from "next/cache";
import { ActionError } from "@/lib/actions/action-error";
import { createClient } from "@/lib/supabase/server";
import {
  canEditModule,
  getSessionContext,
  hasModuleAccess,
  hasOrgContext,
  isAdmin,
  assertCanWrite,
  refuseEdit,
} from "@/lib/auth/session";
import { STORAGE_BUCKETS } from "@/lib/storage/paths";
import { assertUploadedObject, cleanFileName, removeUploadedObject } from "@/lib/storage/uploaded-object-server";
import { KIND_NOTE_MAX, isInsuranceKind, kindFitsScope, type InsuranceScope } from "@/lib/insurance/kinds";
import { parseAmount } from "@/lib/insurance/amount";

const MAX_NOTE = 2000;
const SCOPES: InsuranceScope[] = ["company", "fleet", "vehicle"];
const PERIODS = ["month", "quarter", "half_year", "year"] as const;
const STATUSES = ["active", "cancelled", "expired"] as const;

async function requireInsuranceEdit() {
  const session = await getSessionContext();
  if (!hasOrgContext(session)) throw new ActionError("Unauthorized");
  if (!canEditModule(session, "insurance")) throw refuseEdit(session);
  return session;
}

/** Чтение открыто и на «просмотр»: водителю нужен скан, а не право правки. */
export async function requireInsuranceRead() {
  const session = await getSessionContext();
  if (!hasOrgContext(session)) throw new ActionError("Unauthorized");
  if (!hasModuleAccess(session, "insurance")) throw new ActionError("Forbidden");
  return session;
}

/** Поля полиса из формы. Пустое остаётся пустым — выдумывать нечего. */
function policyFields(form: FormData, orgId: string) {
  const text = (name: string) => String(form.get(name) ?? "").trim();
  const scope = text("scope") as InsuranceScope;
  if (!SCOPES.includes(scope)) throw new ActionError("invalid_scope");
  const kind = text("kind");
  if (!isInsuranceKind(kind)) throw new ActionError("invalid_kind");
  if (!kindFitsScope(kind, scope)) throw new ActionError("invalid_kind");
  const vehicleId = text("vehicle_id") || null;
  // Машина указывается тогда и только тогда, когда полис на машину — то же
  // правило стоит check-constraint'ом в базе.
  if ((scope === "vehicle") !== Boolean(vehicleId)) throw new ActionError("invalid_scope");
  const status = text("status");
  const note = text("note").slice(0, MAX_NOTE);

  return {
    organization_id: orgId,
    scope,
    vehicle_id: vehicleId,
    kind,
    // Уточнение вида (29.10): у «Прочего» это название, у остальных — приписка в названии
    // («Betriebshaftpflicht – Büro»). Короткая метка, не заметка.
    kind_note: text("kind_note").slice(0, KIND_NOTE_MAX) || null,
    insurer: text("insurer"),
    policy_number: text("policy_number"),
    broker: text("broker"),
    broker_contact: text("broker_contact"),
    starts_on: text("starts_on") || null,
    expires_on: text("expires_on") || null,
    main_due_on: text("main_due_on") || null,
    notice_months: text("notice_months") ? Number(text("notice_months")) : null,
    coverage_amount: parseAmount(text("coverage_amount")),
    required_coverage: parseAmount(text("required_coverage")),
    deductible: parseAmount(text("deductible")),
    status: (STATUSES as readonly string[]).includes(status) ? status : "active",
    note,
  };
}

export async function createInsurancePolicy(form: FormData) {
  const session = await requireInsuranceEdit();
  const orgId = session.organization!.id;
  const supabase = await createClient();
  const values = policyFields(form, orgId);

  // Машина должна быть своей: идентификатор приходит из формы.
  if (values.vehicle_id) {
    const { data } = await supabase
      .from("vehicles")
      .select("id")
      .eq("id", values.vehicle_id)
      .eq("organization_id", orgId)
      .maybeSingle();
    if (!data) throw new ActionError("vehicle_not_found");
  }

  const { error } = await supabase
    .from("insurance_policies")
    .insert({ ...values, created_by: session.userId });
  if (error) throw new Error(error.message);
  revalidatePath("/insurance");
  revalidatePath("/fleet");
}

export async function updateInsurancePolicy(id: string, form: FormData) {
  const session = await requireInsuranceEdit();
  const orgId = session.organization!.id;
  const supabase = await createClient();
  const values = policyFields(form, orgId);

  if (values.vehicle_id) {
    const { data } = await supabase
      .from("vehicles")
      .select("id")
      .eq("id", values.vehicle_id)
      .eq("organization_id", orgId)
      .maybeSingle();
    if (!data) throw new ActionError("vehicle_not_found");
  }

  // `.select` ради счётчика строк: UPDATE без совпадений ошибки не даёт.
  const { data, error } = await supabase
    .from("insurance_policies")
    .update(values)
    .eq("id", id)
    .eq("organization_id", orgId)
    .select("id");
  if (error) throw new Error(error.message);
  if (!data?.length) throw new ActionError("policy_not_found");
  revalidatePath("/insurance");
  revalidatePath(`/insurance/${id}`);
  revalidatePath("/fleet");
}

/**
 * Удалить полис может только администратор организации. Причина не в самом
 * полисе, а в том, что тянется за ним: каскад уносит всю историю взносов, и
 * правило «взносы удаляет только администратор» обходилось бы одной кнопкой.
 */
export async function deleteInsurancePolicy(id: string) {
  const session = await getSessionContext();
  if (!hasOrgContext(session)) throw new ActionError("Unauthorized");
  if (!isAdmin(session)) throw new ActionError("Forbidden");
  assertCanWrite(session);
  const orgId = session.organization!.id;
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("insurance_policies")
    .delete()
    .eq("id", id)
    .eq("organization_id", orgId)
    .select("id");
  if (error) throw new Error(error.message);
  if (!data?.length) throw new ActionError("policy_not_found");
  // Кэш роутера держит динамические страницы 30 с (staleTimes): без сброса «назад» показал бы
  // список с удалённым полисом, а карточка машины — его покрытие. Свою страницу полиса не трогаем.
  revalidatePath("/insurance");
  revalidatePath("/fleet");
  revalidatePath("/fleet/[id]", "page");
}

/** Ступень взноса. Прошлые строки не трогаем — из них и складывается история. */
export async function addInsurancePremium(policyId: string, form: FormData) {
  const session = await requireInsuranceEdit();
  const orgId = session.organization!.id;
  const supabase = await createClient();

  const amount = parseAmount(String(form.get("amount") ?? ""));
  if (amount == null) throw new ActionError("invalid_amount");
  const validFrom = String(form.get("valid_from") ?? "").trim();
  if (!validFrom) throw new ActionError("invalid_date");
  const period = String(form.get("period") ?? "year");

  const { data: own } = await supabase
    .from("insurance_policies")
    .select("id")
    .eq("id", policyId)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (!own) throw new ActionError("policy_not_found");

  const { error } = await supabase.from("insurance_premiums").insert({
    organization_id: orgId,
    policy_id: policyId,
    valid_from: validFrom,
    amount,
    period: (PERIODS as readonly string[]).includes(period) ? period : "year",
    note: String(form.get("note") ?? "").trim().slice(0, MAX_NOTE),
    created_by: session.userId,
  });
  if (error) throw new Error(error.message);
  revalidatePath(`/insurance/${policyId}`);
}

/**
 * Удалить ступень взноса может только администратор организации: историю денег
 * хранят десять лет, и переписывать её мимоходом нельзя. Менять строку не может
 * никто — ошибка чинится удалением и новой записью.
 */
export async function deleteInsurancePremium(id: string, policyId: string) {
  const session = await getSessionContext();
  if (!hasOrgContext(session)) throw new ActionError("Unauthorized");
  if (!isAdmin(session)) throw new ActionError("Forbidden");
  assertCanWrite(session);
  const orgId = session.organization!.id;
  const supabase = await createClient();
  // `.select` ради счётчика: политика удаления узкая, и DELETE без совпадений
  // вернул бы успех, не тронув ни строки.
  const { data, error } = await supabase
    .from("insurance_premiums")
    .delete()
    .eq("id", id)
    .eq("organization_id", orgId)
    .select("id");
  if (error) throw new Error(error.message);
  if (!data?.length) throw new ActionError("premium_not_found");
  revalidatePath(`/insurance/${policyId}`);
}

/**
 * Файл полиса: сам полис, условия, счёт, подтверждение для заказчика.
 *
 * Файл уже в бакете: браузер кладёт его сам (`direct-upload.ts`), у server
 * action лимит тела 2 МБ. Сюда приходят `file_path` (папка этого полиса) и
 * `file_name` — путь сверяется с папкой и с тем, что объект на месте.
 */
export async function addInsuranceFile(policyId: string, form: FormData) {
  const session = await requireInsuranceEdit();
  const orgId = session.organization!.id;
  const supabase = await createClient();

  const path = String(form.get("file_path") ?? "").trim();
  if (!path) throw new ActionError("no_file");

  const { data: own } = await supabase
    .from("insurance_policies")
    .select("id")
    .eq("id", policyId)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (!own) throw new ActionError("policy_not_found");

  await assertUploadedObject(path, `${orgId}/insurance/${policyId}/`);

  const title = String(form.get("title") ?? "").trim() || cleanFileName(form.get("file_name"));
  const { error } = await supabase.from("insurance_files").insert({
    organization_id: orgId,
    policy_id: policyId,
    file_path: path,
    title: title.slice(0, 200),
    created_by: session.userId,
  });
  if (error) {
    // Строки не будет — файл без неё никто не найдёт; путь сверен выше.
    await removeUploadedObject(path);
    throw new Error(error.message);
  }
  revalidatePath(`/insurance/${policyId}`);
}

export async function deleteInsuranceFile(id: string, policyId: string) {
  const session = await requireInsuranceEdit();
  // Скан полиса — доказательство перед заказчиком: удаляет администратор (101).
  if (!isAdmin(session)) throw new ActionError("Forbidden");
  const orgId = session.organization!.id;
  const supabase = await createClient();
  const { data: row } = await supabase
    .from("insurance_files")
    .select("file_path")
    .eq("id", id)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (!row) throw new ActionError("notFound");

  // Сначала файл, потом ссылка на него: если бакет откажет, строка останется на
  // месте и человек увидит ошибку. В обратном порядке отказ бакета оставлял бы
  // файл в приватном хранилище навсегда — без строки его уже никто не найдёт.
  if (row.file_path) {
    const { error: rmErr } = await supabase.storage
      .from(STORAGE_BUCKETS.documents)
      .remove([row.file_path]);
    if (rmErr) throw new Error(rmErr.message);
  }
  const { error } = await supabase
    .from("insurance_files")
    .delete()
    .eq("id", id)
    .eq("organization_id", orgId)
    .select("id");
  if (error) throw new Error(error.message);
  revalidatePath(`/insurance/${policyId}`);
}
