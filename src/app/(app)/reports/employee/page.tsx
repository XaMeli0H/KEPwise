// Экран сборки досье сотрудника. Гард — canExportReports; список людей — сервисным
// ключом ПОСЛЕ гарда и строго по локациям, где у членства человека есть право «Отчёты»
// (reportOrgIdsForUser) — та же граница, что у маршрута выгрузки.
// `?employee=` только предвыбирает человека, и только если он уже в этом списке:
// адрес страницы границу не расширяет.
//
// Разделы приходят в форму УЖЕ отфильтрованными по правам (allowedEmployeeSections):
// галочка «Штрафы» не должна стоять на экране у того, кому маршрут всё равно откажет.
import { redirect } from "next/navigation";
import { getSessionContext } from "@/lib/auth/session";
import { homePath } from "@/lib/auth/home";
import { canExportReports } from "@/lib/auth/report-access";
import { reportOrgIdsForUser } from "@/lib/auth/report-access-server";
import { depotLabel } from "@/lib/auth/active-org";
import { createAdminClient } from "@/lib/supabase/admin";
import { LOCALE_LABELS, LOCALES, resolveLocale, t } from "@/lib/i18n/messages";
import { allowedEmployeeSections, EMPLOYEE_SECTIONS } from "@/lib/reports/employee/params";
import { employeeDossierRights } from "@/lib/reports/employee/rights";
import { loadReportEmployees } from "@/lib/reports/employee/employees-server";
import { EmployeeDossierForm } from "@/components/reports/employee-dossier-form";

export default async function EmployeeDossierPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const session = await getSessionContext();
  if (!session) redirect("/login");
  // Без организации, без компании или без права — в свой раздел, а не на жёсткий адрес
  // (петля /fleet ↔ /login). Компания нужна маршруту выгрузки: без неё каждое
  // «Скачать» получило бы 403, так что форму не показываем вовсе.
  if (!session.organization || !session.company || !canExportReports(session)) redirect(homePath(session));

  const locale = resolveLocale(session.profile?.locale);
  const db = createAdminClient();
  const [orgIds, sp] = await Promise.all([reportOrgIdsForUser(db, session), searchParams]);
  const employees = await loadReportEmployees(db, orgIds);

  const wanted = Array.isArray(sp.employee) ? sp.employee[0] : sp.employee;
  const initialEmployeeId = wanted && employees.some((e) => e.id === wanted) ? wanted : null;
  const allowed = new Set(allowedEmployeeSections(employeeDossierRights(session)));
  // Название локации у человека — только когда локаций больше одной: иначе это шум.
  const locations =
    orgIds.length > 1
      ? Object.fromEntries(
          session.depots.filter((d) => orgIds.includes(d.id)).map((d) => [d.id, depotLabel(d, t(locale, "depotHead"))]),
        )
      : null;

  return (
    <EmployeeDossierForm
      title={t(locale, "rptEmployeeDossier")}
      employees={employees}
      locations={locations}
      initialEmployeeId={initialEmployeeId}
      sections={EMPLOYEE_SECTIONS.filter((s) => allowed.has(s.id))}
      languages={LOCALES.map((l) => ({ value: l, label: LOCALE_LABELS[l] }))}
      timezone={session.organization.timezone ?? null}
    />
  );
}
