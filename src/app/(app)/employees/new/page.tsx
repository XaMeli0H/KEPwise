import Link from "next/link";
import { redirect } from "next/navigation";
import { getSessionContext, hasModuleAccess, isAdmin } from "@/lib/auth/session";
import { AddEmployeeForm } from "@/components/personnel/add-employee-form";
import { t, resolveLocale } from "@/lib/i18n/messages";

export default async function NewEmployeePage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  const canAccess =
    isAdmin(session) || hasModuleAccess(session, "fleet") || hasModuleAccess(session, "hr");
  if (!canAccess) redirect("/fleet");

  const locale = resolveLocale(session.profile?.locale);

  return (
    <div className="space-y-4">
      <Link href="/employees" className="text-sm text-muted-foreground hover:underline">
        ← {t(locale, "back")}
      </Link>
      <h1 className="text-xl font-semibold">{t(locale, "addEmployee")}</h1>
      <AddEmployeeForm redirectOnSuccess />
    </div>
  );
}
