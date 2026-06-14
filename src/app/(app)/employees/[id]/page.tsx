// src/app/(app)/employees/[id]/page.tsx
import Link from "next/link";
import { redirect, notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getSessionContext, hasModuleAccess, isAdmin } from "@/lib/auth/session";
import { archiveEmployee, restoreEmployee, setEmploymentType } from "@/lib/actions/personnel";
import { OnboardingChecklist } from "@/components/personnel/onboarding-checklist";
import { DocumentsSection } from "@/components/personnel/documents-section";
import { SickLeaveSection } from "@/components/personnel/sick-leave-section";
import { Button } from "@/components/ui/button";
import { Label, Select } from "@/components/ui/input";
import { t, type Locale } from "@/lib/i18n/messages";
import type { Employee, EmployeeDocument, EmploymentType, SickLeave } from "@/types/database";

export default async function EmployeeDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");

  const canAccess =
    isAdmin(session) ||
    hasModuleAccess(session, "hr") ||
    hasModuleAccess(session, "fleet");
  if (!canAccess) redirect("/fleet");

  const supabase = await createClient();
  const orgId = session.organization.id;

  const [{ data: employee }, { data: documents }, { data: leaves }] = await Promise.all([
    supabase.from("employees").select("*").eq("id", id).eq("organization_id", orgId).single(),
    supabase
      .from("employee_documents")
      .select("*")
      .eq("employee_id", id)
      .eq("organization_id", orgId)
      .order("created_at"),
    supabase
      .from("sick_leaves")
      .select("*")
      .eq("employee_id", id)
      .eq("organization_id", orgId)
      .order("starts_on", { ascending: false }),
  ]);

  if (!employee) notFound();

  const e = employee as Employee;
  const locale = (session.profile?.locale === "ru" ? "ru" : "de") as Locale;
  const today = new Date().toISOString().slice(0, 10);

  async function updateType(formData: FormData) {
    "use server";
    await setEmploymentType({
      employee_id: id,
      employment_type: String(formData.get("employment_type")) as EmploymentType,
    });
  }

  return (
    <div className="space-y-4">
      <Link href="/employees" className="text-sm text-slate-500 hover:underline">
        ← {t(locale, "back")}
      </Link>

      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-semibold">{e.full_name}</h1>
          {e.employee_code && (
            <p className="text-sm text-slate-500">{e.employee_code}</p>
          )}
        </div>
        {e.archived_at && (
          <span className="rounded-full bg-slate-200 px-2 py-0.5 text-xs text-slate-600">
            {t(locale, "archivedLabel")}
          </span>
        )}
      </div>

      <section className="rounded-2xl bg-white p-4 shadow-sm">
        <form action={updateType} className="space-y-2">
          <Label htmlFor="employment_type">{t(locale, "employmentType")}</Label>
          <div className="flex gap-2">
            <Select
              id="employment_type"
              name="employment_type"
              defaultValue={e.employment_type}
              className="flex-1"
            >
              <option value="full_time">{t(locale, "fullTime")}</option>
              <option value="part_time">{t(locale, "partTime")}</option>
              <option value="mini_job">{t(locale, "miniJob")}</option>
              <option value="unknown">{t(locale, "unknownType")}</option>
            </Select>
            <Button type="submit" variant="secondary">
              {t(locale, "save")}
            </Button>
          </div>
        </form>
      </section>

      <OnboardingChecklist employeeId={id} onboarding={e.onboarding} locale={locale} />

      <DocumentsSection
        employeeId={id}
        documents={(documents as EmployeeDocument[]) ?? []}
        today={today}
        locale={locale}
      />

      <SickLeaveSection
        employeeId={id}
        leaves={(leaves as SickLeave[]) ?? []}
        today={today}
        locale={locale}
      />

      <section className="rounded-2xl bg-white p-4 shadow-sm">
        {e.archived_at ? (
          <form
            action={async () => {
              "use server";
              await restoreEmployee({ id });
            }}
          >
            <Button type="submit" variant="secondary" className="w-full">
              {t(locale, "restoreEmployee")}
            </Button>
          </form>
        ) : (
          <form
            action={async () => {
              "use server";
              await archiveEmployee({ id });
            }}
          >
            <Button type="submit" variant="danger" className="w-full">
              {t(locale, "archiveEmployee")}
            </Button>
          </form>
        )}
      </section>
    </div>
  );
}
