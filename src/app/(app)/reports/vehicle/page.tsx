// Экран сборки досье машины (спек § 5.1, § 8). Гард — canExportReports; список машин —
// сервисным ключом ПОСЛЕ гарда и строго по локациям, где у членства человека есть право
// «Отчёты» (reportOrgIdsForUser, SG3) — та же граница, что у маршрута выгрузки.
// `?vehicle=` только предвыбирает машину, и только если она уже в этом списке:
// адрес страницы границу не расширяет.
import { redirect } from "next/navigation";
import { getSessionContext } from "@/lib/auth/session";
import { homePath } from "@/lib/auth/home";
import { canExportReports } from "@/lib/auth/report-access";
import { reportOrgIdsForUser } from "@/lib/auth/report-access-server";
import { depotLabel } from "@/lib/auth/active-org";
import { createAdminClient } from "@/lib/supabase/admin";
import { LOCALE_LABELS, LOCALES, resolveLocale, t } from "@/lib/i18n/messages";
import { VEHICLE_SECTIONS } from "@/lib/reports/vehicle/params";
import { loadReportVehicles } from "@/lib/reports/vehicle/vehicles-server";
import { vehicleDossierRightsByOrg } from "@/lib/reports/vehicle/rights-server";
import { VehicleDossierForm } from "@/components/reports/vehicle-dossier-form";

export default async function VehicleDossierPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const session = await getSessionContext();
  if (!session) redirect("/login");
  // Без организации, без компании или без права — в свой раздел, а не на жёсткий адрес
  // (петля /fleet ↔ /login). Компания нужна маршруту выгрузки (export-server): без неё
  // каждое «Скачать» получило бы 403, так что форму не показываем вовсе.
  if (!session.organization || !session.company || !canExportReports(session)) redirect(homePath(session));

  const locale = resolveLocale(session.profile?.locale);
  const db = createAdminClient();
  const [orgIds, sp] = await Promise.all([reportOrgIdsForUser(db, session), searchParams]);
  const [vehicles, rightsByOrg] = await Promise.all([
    loadReportVehicles(db, orgIds),
    vehicleDossierRightsByOrg(db, session, orgIds),
  ]);

  const wanted = Array.isArray(sp.vehicle) ? sp.vehicle[0] : sp.vehicle;
  const initialVehicleId = wanted && vehicles.some((v) => v.id === wanted) ? wanted : null;
  // Название локации у машины — только когда локаций больше одной: иначе это шум.
  const locations =
    orgIds.length > 1
      ? Object.fromEntries(
          session.depots.filter((d) => orgIds.includes(d.id)).map((d) => [d.id, depotLabel(d, t(locale, "depotHead"))]),
        )
      : null;

  return (
    <VehicleDossierForm
      title={t(locale, "rptVehicleDossier")}
      vehicles={vehicles}
      locations={locations}
      initialVehicleId={initialVehicleId}
      sections={VEHICLE_SECTIONS}
      languages={LOCALES.map((l) => ({ value: l, label: LOCALE_LABELS[l] }))}
      timezone={session.organization.timezone ?? null}
      // Право «ДТП и штрафы» — в локации ВЫБРАННОЙ машины, как у выгрузки
      // (rights-server.ts): экран и файл отвечают одинаково (R5).
      rightsByOrg={rightsByOrg}
    />
  );
}
