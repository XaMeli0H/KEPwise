import { redirect } from "next/navigation";
import { homePath } from "@/lib/auth/home";
import { getSessionContext, canEditModule } from "@/lib/auth/session";
import { AddEmployeeForm } from "@/components/personnel/add-employee-form";
import { t, resolveLocale } from "@/lib/i18n/messages";

export default async function NewEmployeePage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  const canAccess =
    canEditModule(session, "fleet") || canEditModule(session, "hr");
  if (!canAccess) redirect(homePath(session));

  const locale = resolveLocale(session.profile?.locale);

  return (
    <div className="space-y-4">
      <h1 className="split-lead text-xl font-semibold">{t(locale, "addEmployee")}</h1>
      <AddEmployeeForm redirectOnSuccess />
    </div>
  );
}
