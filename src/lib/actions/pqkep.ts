// src/lib/actions/pqkep.ts
"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getSessionContext, canEditModule } from "@/lib/auth/session";
import { recordAuditEvent } from "@/lib/audit/log";
import type { EmploymentType, PqStatus } from "@/types/database";

async function requireComplianceAccess() {
  const session = await getSessionContext();
  if (!session?.membership || !session.organization) {
    throw new Error("Unauthorized");
  }
  if (!canEditModule(session, "compliance")) throw new Error("Forbidden");
  return session;
}

export async function savePqProfile(input: {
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
  pq_status: PqStatus;
  pq_number: string;
  pq_listed_since: string | null;
}) {
  const session = await requireComplianceAccess();
  const supabase = await createClient();
  const orgId = session.organization!.id;

  // organization_id ПОСЛЕ спреда: аргументы server action приходят с клиента,
  // подсунутый input.organization_id не должен перекрыть пин организации.
  const { error } = await supabase
    .from("pq_company_profiles")
    .upsert({ ...input, organization_id: orgId }, { onConflict: "organization_id" });
  if (error) throw new Error(error.message);

  await recordAuditEvent({
    organizationId: orgId,
    actorId: session.userId,
    entityType: "pq_company_profile",
    entityId: orgId,
    action: "saved",
    payload: { pq_status: input.pq_status },
  });
  revalidatePath("/pqkep");
  revalidatePath("/pqkep/profile");
}

// Переопределения численности: пустые оба значения = удалить строку (вернуться к расчёту).
export async function saveHeadcountOverrides(input: {
  year: number;
  rows: { category: EmploymentType; total_count: number | null; kep_count: number | null }[];
}) {
  const session = await requireComplianceAccess();
  const supabase = await createClient();
  const orgId = session.organization!.id;

  const toDelete = input.rows.filter((r) => r.total_count === null && r.kep_count === null);
  const toUpsert = input.rows.filter((r) => r.total_count !== null || r.kep_count !== null);

  if (toDelete.length) {
    const { error } = await supabase
      .from("pq_headcount_overrides")
      .delete()
      .eq("organization_id", orgId)
      .eq("year", input.year)
      .in("category", toDelete.map((r) => r.category));
    if (error) throw new Error(error.message);
  }
  if (toUpsert.length) {
    const { error } = await supabase.from("pq_headcount_overrides").upsert(
      toUpsert.map((r) => ({
        organization_id: orgId,
        year: input.year,
        category: r.category,
        total_count: r.total_count,
        kep_count: r.kep_count,
      })),
      { onConflict: "organization_id,year,category" },
    );
    if (error) throw new Error(error.message);
  }

  // Переопределения попадают в официальный отчёт — фиксируем след (ср. аудит
  // employment_type_changed в personnel.ts).
  await recordAuditEvent({
    organizationId: orgId,
    actorId: session.userId,
    entityType: "pq_headcount_override",
    entityId: orgId,
    action: "saved",
    payload: {
      year: input.year,
      set: toUpsert,
      cleared: toDelete.map((r) => r.category),
    },
  });
  revalidatePath("/pqkep/data");
  revalidatePath("/pqkep");
}

export async function savePqRevenue(input: {
  year: number;
  total_cents: number | null;
  kep_cents: number | null;
  through_date: string | null;
}) {
  const session = await requireComplianceAccess();
  const supabase = await createClient();
  const orgId = session.organization!.id;

  const { error } = await supabase.from("pq_revenues").upsert(
    { ...input, organization_id: orgId },
    { onConflict: "organization_id,year" },
  );
  if (error) throw new Error(error.message);

  await recordAuditEvent({
    organizationId: orgId,
    actorId: session.userId,
    entityType: "pq_revenue",
    entityId: orgId,
    action: "saved",
    payload: { year: input.year, total_cents: input.total_cents, kep_cents: input.kep_cents },
  });
  revalidatePath("/pqkep/data");
  revalidatePath("/pqkep");
}

export async function addPqSubcontractor(input: { name: string; address: string }) {
  const session = await requireComplianceAccess();
  const supabase = await createClient();
  const orgId = session.organization!.id;
  if (!input.name.trim()) throw new Error("name_required");

  const { data, error } = await supabase
    .from("pq_subcontractors")
    .insert({
      organization_id: orgId,
      name: input.name.trim(),
      address: input.address.trim(),
    })
    .select("id")
    .single();
  if (error) throw new Error(error.message);

  await recordAuditEvent({
    organizationId: orgId,
    actorId: session.userId,
    entityType: "pq_subcontractor",
    entityId: data.id,
    action: "created",
    payload: { name: input.name.trim() },
  });
  revalidatePath("/pqkep/data");
}

export async function archivePqSubcontractor(input: { id: string }) {
  const session = await requireComplianceAccess();
  const supabase = await createClient();
  const orgId = session.organization!.id;

  const { error } = await supabase
    .from("pq_subcontractors")
    .update({ archived_at: new Date().toISOString() })
    .eq("id", input.id)
    .eq("organization_id", orgId);
  if (error) throw new Error(error.message);

  await recordAuditEvent({
    organizationId: orgId,
    actorId: session.userId,
    entityType: "pq_subcontractor",
    entityId: input.id,
    action: "archived",
    payload: {},
  });
  revalidatePath("/pqkep/data");
}

export async function savePqSubcontractorRevenue(input: {
  subcontractor_id: string;
  year: number;
  amount_cents: number | null;
}) {
  const session = await requireComplianceAccess();
  const supabase = await createClient();
  const orgId = session.organization!.id;

  const { error } = await supabase.from("pq_subcontractor_revenues").upsert(
    { ...input, organization_id: orgId },
    { onConflict: "subcontractor_id,year" },
  );
  if (error) throw new Error(error.message);

  await recordAuditEvent({
    organizationId: orgId,
    actorId: session.userId,
    entityType: "pq_subcontractor_revenue",
    entityId: input.subcontractor_id,
    action: "saved",
    payload: { year: input.year, amount_cents: input.amount_cents },
  });
  revalidatePath("/pqkep/data");
}
