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
