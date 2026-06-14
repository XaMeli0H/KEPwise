import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getSessionContext, hasModuleAccess, isAdmin } from "@/lib/auth/session";
import { createEmployee } from "@/lib/actions/employees";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { t, type Locale } from "@/lib/i18n/messages";
import type { Employee } from "@/types/database";

export default async function EmployeesPage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");

  const canAccess =
    isAdmin(session) ||
    hasModuleAccess(session, "fleet") ||
    hasModuleAccess(session, "hr");
  if (!canAccess) redirect("/fleet");

  const supabase = await createClient();
  const { data: employees } = await supabase
    .from("employees")
    .select("*")
    .eq("organization_id", session.organization.id)
    .order("full_name");

  const locale = (session.profile?.locale === "ru" ? "ru" : "de") as Locale;

  async function addEmployee(formData: FormData) {
    "use server";
    await createEmployee({
      full_name: String(formData.get("full_name")),
      employee_code: String(formData.get("employee_code") ?? "") || undefined,
    });
  }

  return (
    <div>
      <h1 className="mb-4 text-xl font-semibold">{t(locale, "employees")}</h1>

      <form action={addEmployee} className="mb-6 space-y-3 rounded-2xl bg-white p-4 shadow-sm">
        <p className="text-sm font-semibold">{t(locale, "addEmployee")}</p>
        <div>
          <Label htmlFor="full_name">{t(locale, "name")}</Label>
          <Input id="full_name" name="full_name" required />
        </div>
        <div>
          <Label htmlFor="employee_code">Code</Label>
          <Input id="employee_code" name="employee_code" />
        </div>
        <Button type="submit" className="w-full">
          {t(locale, "save")}
        </Button>
      </form>

      <div className="space-y-2">
        {(employees as Employee[] | null)?.length ? (
          (employees as Employee[]).map((e) => (
            <div
              key={e.id}
              className="rounded-2xl border border-slate-200 bg-white p-4 text-sm"
            >
              <p className="font-medium">{e.full_name}</p>
              {e.employee_code && (
                <p className="text-slate-500">{e.employee_code}</p>
              )}
              {!e.is_active && (
                <p className="text-xs text-red-500">Inactive</p>
              )}
            </div>
          ))
        ) : (
          <p className="rounded-2xl bg-white p-6 text-center text-sm text-slate-500">
            {t(locale, "noEmployees")}
          </p>
        )}
      </div>
    </div>
  );
}
