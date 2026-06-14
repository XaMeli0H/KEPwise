// src/app/(app)/employees/page.tsx
import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getSessionContext, hasModuleAccess, isAdmin } from "@/lib/auth/session";
import { createEmployee } from "@/lib/actions/employees";
import { onboardingProgress } from "@/lib/personnel/onboarding";
import { documentStatus } from "@/lib/personnel/documents";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { t, type Locale } from "@/lib/i18n/messages";
import type { Employee, EmployeeDocument } from "@/types/database";

export default async function EmployeesPage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");

  const canAccess =
    isAdmin(session) ||
    hasModuleAccess(session, "fleet") ||
    hasModuleAccess(session, "hr");
  if (!canAccess) redirect("/fleet");

  const supabase = await createClient();
  const orgId = session.organization.id;
  const today = new Date().toISOString().slice(0, 10);

  const [{ data: employees }, { data: documents }] = await Promise.all([
    supabase.from("employees").select("*").eq("organization_id", orgId).order("full_name"),
    supabase
      .from("employee_documents")
      .select("employee_id, expires_on")
      .eq("organization_id", orgId),
  ]);

  const locale = (session.profile?.locale === "ru" ? "ru" : "de") as Locale;

  // Set of employee ids that have at least one expired/expiring document.
  type DocRow = Pick<EmployeeDocument, "employee_id" | "expires_on">;
  const employeesWithDocWarning = new Set<string>();
  for (const doc of (documents as DocRow[] | null) ?? []) {
    const status = documentStatus(doc.expires_on, today);
    if (status === "expired" || status === "expiring") {
      employeesWithDocWarning.add(doc.employee_id);
    }
  }

  const all = (employees as Employee[] | null) ?? [];
  const active = all.filter((e) => !e.archived_at);
  const archived = all.filter((e) => e.archived_at);

  async function addEmployee(formData: FormData) {
    "use server";
    await createEmployee({
      full_name: String(formData.get("full_name")),
      employee_code: String(formData.get("employee_code") ?? "") || undefined,
    });
  }

  function row(e: Employee) {
    const progress = onboardingProgress(e.onboarding);
    const docWarning = employeesWithDocWarning.has(e.id);
    return (
      <Link
        key={e.id}
        href={`/employees/${e.id}`}
        className="flex items-center justify-between rounded-2xl border border-slate-200 bg-white p-4 text-sm hover:border-blue-300"
      >
        <div>
          <p className="font-medium">{e.full_name}</p>
          {e.employee_code && <p className="text-slate-500">{e.employee_code}</p>}
          {!e.is_active && <p className="text-xs text-red-500">{t(locale, "inactive")}</p>}
        </div>
        <div className="flex items-center gap-2">
          {docWarning && (
            <span className="size-2 rounded-full bg-amber-500" title={t(locale, "docExpiring")} />
          )}
          <span className="text-xs text-slate-400">{progress.percent}%</span>
        </div>
      </Link>
    );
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
        {active.length ? (
          active.map(row)
        ) : (
          <p className="rounded-2xl bg-white p-6 text-center text-sm text-slate-500">
            {t(locale, "noEmployees")}
          </p>
        )}
      </div>

      {archived.length > 0 && (
        <details className="mt-6">
          <summary className="cursor-pointer text-sm text-slate-500">
            {t(locale, "showArchived")} ({archived.length})
          </summary>
          <div className="mt-2 space-y-2 opacity-60">{archived.map(row)}</div>
        </details>
      )}
    </div>
  );
}
