"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getSessionContext, hasModuleAccess } from "@/lib/auth/session";

async function requireEmployeeAccess() {
  const session = await getSessionContext();
  if (!session?.membership || !session.organization) {
    throw new Error("Unauthorized");
  }
  const canAccess =
    session.membership.role === "admin" ||
    hasModuleAccess(session, "fleet") ||
    hasModuleAccess(session, "hr");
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
export type AddEmployeeState = { error?: "codeTaken" | "addFailed"; ok?: boolean };

export async function addEmployeeFormAction(
  _prev: AddEmployeeState,
  formData: FormData,
): Promise<AddEmployeeState> {
  const session = await requireEmployeeAccess();
  const supabase = await createClient();
  const code = String(formData.get("employee_code") ?? "").trim();
  const { error } = await supabase.from("employees").insert({
    organization_id: session.organization!.id,
    full_name: String(formData.get("full_name") ?? "").trim(),
    employee_code: code || null,
    is_driver: true,
  });
  if (error) {
    return { error: error.code === "23505" ? "codeTaken" : "addFailed" };
  }
  revalidatePath("/employees");
  revalidatePath("/fleet");
  return { ok: true };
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
