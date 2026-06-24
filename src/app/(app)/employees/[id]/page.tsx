// src/app/(app)/employees/[id]/page.tsx
import Link from "next/link";
import { redirect, notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getSessionContext, hasModuleAccess, isAdmin } from "@/lib/auth/session";
import { archiveEmployee, restoreEmployee, setEmploymentType } from "@/lib/actions/personnel";
import { setEmployeeDetails } from "@/lib/actions/employees";
import { OnboardingChecklist } from "@/components/personnel/onboarding-checklist";
import { DocumentsSection } from "@/components/personnel/documents-section";
import { SickLeaveSection } from "@/components/personnel/sick-leave-section";
import { Button } from "@/components/ui/button";
import { Input, Label, Select } from "@/components/ui/input";
import { remainingVacation, type VacationLeaveLite } from "@/lib/scheduling/vacation";
import { t, tFormat, resolveLocale } from "@/lib/i18n/messages";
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

  const [{ data: employee }, { data: documents }, { data: sickLeaves }, { data: vacationLeaves }] =
    await Promise.all([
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
      supabase
        .from("leaves")
        .select("leave_type, status, starts_on, ends_on")
        .eq("employee_id", id)
        .eq("organization_id", orgId),
    ]);

  if (!employee) notFound();

  const e = employee as Employee;
  const locale = resolveLocale(session.profile?.locale);
  const today = new Date().toISOString().slice(0, 10);
  const year = Number(today.slice(0, 4));
  const remaining = remainingVacation(
    e.vacation_days_per_year,
    ((vacationLeaves as VacationLeaveLite[] | null) ?? []),
    year,
  );

  async function updateType(formData: FormData) {
    "use server";
    await setEmploymentType({
      employee_id: id,
      employment_type: String(formData.get("employment_type")) as EmploymentType,
    });
  }

  async function updateDetails(formData: FormData) {
    "use server";
    const vacationRaw = String(formData.get("vacation_days_per_year") ?? "").trim();
    await setEmployeeDetails({
      employee_id: id,
      first_name: String(formData.get("first_name") ?? "").trim(),
      last_name: String(formData.get("last_name") ?? "").trim(),
      phone: String(formData.get("phone") ?? "").trim(),
      address: String(formData.get("address") ?? "").trim(),
      birth_date: String(formData.get("birth_date") ?? "").trim() || null,
      notes: String(formData.get("notes") ?? "").trim(),
      vacation_days_per_year: vacationRaw ? Number(vacationRaw) : null,
    });
  }

  return (
    <div className="space-y-4">
      <Link href="/employees" className="text-sm text-muted-foreground hover:underline">
        ← {t(locale, "back")}
      </Link>

      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-semibold">{e.full_name}</h1>
          {e.employee_code && (
            <p className="text-sm text-muted-foreground">{e.employee_code}</p>
          )}
        </div>
        {e.archived_at && (
          <span className="rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">
            {t(locale, "archivedLabel")}
          </span>
        )}
      </div>

      <section className="rounded-2xl bg-card p-4 shadow-sm">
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

      <section className="rounded-2xl bg-card p-4 shadow-sm">
        <form action={updateDetails} className="space-y-3">
          <p className="text-sm font-semibold">{t(locale, "details")}</p>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <Label htmlFor="first_name">{t(locale, "firstName")}</Label>
              <Input id="first_name" name="first_name" defaultValue={e.first_name} />
            </div>
            <div>
              <Label htmlFor="last_name">{t(locale, "lastName")}</Label>
              <Input id="last_name" name="last_name" defaultValue={e.last_name} />
            </div>
          </div>
          <div>
            <Label htmlFor="phone">{t(locale, "phone")}</Label>
            <Input id="phone" name="phone" type="tel" inputMode="tel" defaultValue={e.phone} />
          </div>
          <div>
            <Label htmlFor="address">{t(locale, "address")}</Label>
            <Input id="address" name="address" defaultValue={e.address} />
          </div>
          <div>
            <Label htmlFor="birth_date">{t(locale, "birthDate")}</Label>
            <Input id="birth_date" name="birth_date" type="date" defaultValue={e.birth_date ?? ""} />
          </div>
          <div>
            <Label htmlFor="vacation_days_per_year">{t(locale, "vacationEntitlement")}</Label>
            <Input
              id="vacation_days_per_year"
              name="vacation_days_per_year"
              type="number"
              min={0}
              inputMode="numeric"
              defaultValue={e.vacation_days_per_year ?? ""}
            />
            {remaining !== null && (
              <p className="mt-1 text-xs text-muted-foreground">
                {tFormat(locale, "vacationRemaining", {
                  remaining,
                  total: e.vacation_days_per_year ?? 0,
                })}
              </p>
            )}
          </div>
          <div>
            <Label htmlFor="notes">{t(locale, "notes")}</Label>
            <textarea
              id="notes"
              name="notes"
              rows={3}
              defaultValue={e.notes}
              className="min-h-11 w-full rounded-xl border border-border bg-card px-3 py-2 text-sm outline-none ring-blue-500 focus:ring-2"
            />
          </div>
          <Button type="submit" variant="secondary" className="w-full">
            {t(locale, "save")}
          </Button>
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
        leaves={(sickLeaves as SickLeave[]) ?? []}
        today={today}
        locale={locale}
      />

      <section className="rounded-2xl bg-card p-4 shadow-sm">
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
