"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { parsePersonalIds, type PersonalIds } from "@/lib/personnel/ids";
import { getSessionContext, canEditModule } from "@/lib/auth/session";
import type { EmploymentType } from "@/types/database";

async function requireEmployeeAccess() {
  const session = await getSessionContext();
  if (!session?.membership || !session.organization) {
    throw new Error("Unauthorized");
  }
  const canAccess =
    canEditModule(session, "fleet") ||
    canEditModule(session, "hr");
  if (!canAccess) throw new Error("Forbidden");
  return session;
}

export async function createEmployee(input: {
  full_name: string;
  employee_code?: string;
  is_driver?: boolean;
}) {
  const session = await requireEmployeeAccess();
  const supabase = await createClient();

  const { error } = await supabase.from("employees").insert({
    organization_id: session.organization!.id,
    full_name: input.full_name,
    employee_code: input.employee_code ?? null,
    is_driver: input.is_driver ?? true,
  });

  if (error) throw new Error(error.message);
  revalidatePath("/employees");
  revalidatePath("/fleet");
}

// Form action for useActionState: returns an error key instead of throwing, so a
// duplicate employee_code shows a friendly message instead of a 500.
export type AddEmployeeState = {
  error?: "codeTaken" | "addFailed" | "personalIdsInvalid";
  ok?: boolean;
};

export async function addEmployeeFormAction(
  _prev: AddEmployeeState,
  formData: FormData,
): Promise<AddEmployeeState> {
  const session = await requireEmployeeAccess();
  const supabase = await createClient();
  const code = String(formData.get("employee_code") ?? "").trim();
  const firstName = String(formData.get("first_name") ?? "").trim();
  const lastName = String(formData.get("last_name") ?? "").trim();
  const fullName = [firstName, lastName].filter(Boolean).join(" ").trim();
  const birth = String(formData.get("birth_date") ?? "").trim();
  const employedSince = String(formData.get("employed_since") ?? "").trim();
  const vacationRaw = String(formData.get("vacation_days_per_year") ?? "").trim();
  const adjustRaw = String(formData.get("vacation_days_adjustment") ?? "").trim();
  if (!fullName) return { error: "addFailed" };
  // Кадровые номера проверяем и на сервере: браузерная проверка снимается
  // отключённым JS или подделанным запросом.
  const personalIds = parsePersonalIds(formData);
  if (!personalIds.valid) return { error: "personalIdsInvalid" };
  const { error } = await supabase.from("employees").insert({
    organization_id: session.organization!.id,
    full_name: fullName,
    first_name: firstName,
    last_name: lastName,
    phone: String(formData.get("phone") ?? "").trim(),
    address: String(formData.get("address") ?? "").trim(),
    employee_code: code || null,
    is_driver: true,
    birth_date: birth || null,
    employed_since: employedSince || null,
    notes: String(formData.get("notes") ?? "").trim(),
    vacation_days_per_year: vacationRaw ? Number(vacationRaw) : null,
    vacation_days_adjustment: adjustRaw ? Number(adjustRaw) : 0,
    ...personalIds.values,
  });
  if (error) {
    return { error: error.code === "23505" ? "codeTaken" : "addFailed" };
  }
  revalidatePath("/employees");
  revalidatePath("/fleet");
  return { ok: true };
}

// Edit basic info / birth date / notes / annual vacation entitlement on an
// existing employee. full_name is rebuilt from first+last when those are provided.
export async function setEmployeeDetails(input: {
  employee_id: string;
  employment_type?: EmploymentType;
  first_name?: string;
  last_name?: string;
  phone?: string;
  address?: string;
  birth_date?: string | null;
  employed_since?: string | null;
  employed_until?: string | null;
  notes?: string;
  /**
   * Кадровые номера одним блоком — уже нормализованные и проверенные
   * parsePersonalIds на границе с формой.
   */
  personal_ids?: PersonalIds;
  /** FLEX-водитель («универсальный»): ездит по разным турам со своей машиной. */
  is_flex?: boolean;
  vacation_days_per_year?: number | null;
  // Дельта к накопленной корректировке остатка: +N добавит дни, −N убавит.
  // Поле в форме всегда стартует с 0, прибавляется к текущему значению.
  vacation_days_adjustment_delta?: number;
}) {
  const session = await requireEmployeeAccess();
  const supabase = await createClient();
  const patch: Record<string, unknown> = {};
  if (input.employment_type !== undefined) patch.employment_type = input.employment_type;
  if (input.first_name !== undefined) patch.first_name = input.first_name;
  if (input.last_name !== undefined) patch.last_name = input.last_name;
  if (input.first_name !== undefined || input.last_name !== undefined) {
    const full = [input.first_name ?? "", input.last_name ?? ""].filter(Boolean).join(" ").trim();
    if (full) patch.full_name = full;
  }
  if (input.phone !== undefined) patch.phone = input.phone;
  if (input.address !== undefined) patch.address = input.address;
  if (input.birth_date !== undefined) patch.birth_date = input.birth_date || null;
  if (input.employed_since !== undefined) patch.employed_since = input.employed_since || null;
  if (input.employed_until !== undefined) patch.employed_until = input.employed_until || null;
  if (input.notes !== undefined) patch.notes = input.notes;
  if (input.personal_ids !== undefined) Object.assign(patch, input.personal_ids);
  if (input.is_flex !== undefined) patch.is_flex = input.is_flex;
  if (input.vacation_days_per_year !== undefined)
    patch.vacation_days_per_year = input.vacation_days_per_year;
  if (input.vacation_days_adjustment_delta) {
    // Прибавляем дельту к текущему накопленному значению (read-modify-write).
    const { data: cur } = await supabase
      .from("employees")
      .select("vacation_days_adjustment")
      .eq("id", input.employee_id)
      .eq("organization_id", session.organization!.id)
      .single();
    const base = Number(cur?.vacation_days_adjustment ?? 0);
    patch.vacation_days_adjustment = base + input.vacation_days_adjustment_delta;
  }
  const { error } = await supabase
    .from("employees")
    .update(patch)
    .eq("id", input.employee_id)
    .eq("organization_id", session.organization!.id);
  if (error) throw new Error(error.message);
  revalidatePath(`/employees/${input.employee_id}`);
  revalidatePath("/employees");
}

export async function updateEmployee(
  id: string,
  input: { full_name: string; employee_code?: string; is_active: boolean },
) {
  const session = await requireEmployeeAccess();
  const supabase = await createClient();

  const { error } = await supabase
    .from("employees")
    .update({
      full_name: input.full_name,
      employee_code: input.employee_code ?? null,
      is_active: input.is_active,
    })
    .eq("id", id)
    .eq("organization_id", session.organization!.id);

  if (error) throw new Error(error.message);
  revalidatePath("/employees");
}
