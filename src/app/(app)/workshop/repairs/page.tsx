// src/app/(app)/workshop/repairs/page.tsx — ремонты фирмы и регламент обслуживания.
//
// Ремонты живут только здесь (спек Веркштата §3.2): список всей фирмы независимо от
// активной локации, вкладка «Регламент» (?tab=plan) — прежний ServicePlanBoard.
import Link from "next/link";
import { redirect } from "next/navigation";
import { homePath } from "@/lib/auth/home";
import {
  canEditModule,
  canWrite,
  getSessionContext,
  hasModuleAccess,
  isAdmin,
  moduleEditRightIgnoringScope,
  type OrgSessionContext,
} from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { readAll } from "@/lib/supabase/paged";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { todayIn } from "@/lib/i18n/datetime";
import {
  getCompanyRepairs,
  getRepairVehicles,
  getVehicleRepairStats,
  type RepairFilters,
} from "@/lib/maintenance/query";
import { workshopCompanyId } from "@/lib/workshop/require-server";
import type { RepairStage } from "@/lib/workshop/repair-stage";
import type { VehicleLite } from "@/lib/workshop/service-plan";
import { AppIcon } from "@/components/ui/app-icon";
import { RepairFormsSlot } from "@/components/workshop/repair-forms-slot";
import { RepairsBoard } from "@/components/workshop/repairs-board";
import { RepairsFilters } from "@/components/workshop/repairs-filters";
import { ServicePlanBoard } from "@/components/workshop/service-plan-board";
import { VehicleRepairStatsCard } from "@/components/workshop/vehicle-repair-stats";
import type { ServicePlanItem, VehicleServicePoint } from "@/types/database";

type SP = {
  tab?: string;
  stage?: string;
  vehicle?: string;
  org?: string;
  warranty?: string;
  year?: string;
  new?: string;
  recorded?: string;
};

type PlanVehicle = VehicleLite & { fleet_number: string };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function WorkshopRepairsPage({ searchParams }: { searchParams: Promise<SP> }) {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  // TODO(workshop-page-guard): право по активной организации; нужно «maintenance в любой организации фирмы».
  if (!hasModuleAccess(session, "maintenance") && !isAdmin(session)) redirect(homePath(session));

  const org = session as OrgSessionContext;
  const locale = resolveLocale(session.profile?.locale);
  const sp = await searchParams;
  const planTab = sp.tab === "plan";
  const readOnly = !canWrite(session);

  const tabs = [
    { href: "/workshop/repairs", label: t(locale, "workshopRepairs"), on: !planTab },
    { href: "/workshop/repairs?tab=plan", label: t(locale, "servicePlan"), on: planTab },
  ];

  return (
    <div className="space-y-3">
      <div>
        <h1 className="page-title">{t(locale, "workshopRepairs")}</h1>
        <p className="text-sm text-muted-foreground">{t(locale, "repairListSubtitle")}</p>
      </div>
      <nav aria-label={t(locale, "repairListAria")} className="ios-segmented flex rounded-full bg-muted/80 p-1">
        {tabs.map((tab) => (
          <Link
            key={tab.href}
            href={tab.href}
            replace
            prefetch={false}
            aria-current={tab.on ? "page" : undefined}
            className={`flex min-h-10 min-w-0 flex-1 items-center justify-center truncate rounded-full px-3 text-sm transition-[background-color,box-shadow,color] duration-200 ${
              tab.on
                ? "bg-[var(--card)] font-semibold text-foreground shadow-[0_1px_4px_rgba(2,6,23,0.18)] dark:bg-foreground/20"
                : "text-muted-foreground active:bg-foreground/5"
            }`}
          >
            {tab.label}
          </Link>
        ))}
      </nav>
      {readOnly && (
        <p className="rounded-xl border border-red-500/45 bg-red-500/12 p-3 text-sm text-red-700 dark:text-red-300">
          {t(locale, "billingReadOnlyBanner")}
        </p>
      )}
      {planTab ? (
        <PlanTab session={org} readOnly={readOnly} />
      ) : (
        <RepairsTab session={org} sp={sp} />
      )}
    </div>
  );
}

async function RepairsTab({ session, sp }: { session: OrgSessionContext; sp: SP }) {
  const locale = resolveLocale(session.profile?.locale);
  const tz = session.organization.timezone;
  const companyId = workshopCompanyId(session);
  // Право без учёта «Все локации»: мастерская общая на фирму (как «Инвентарь»).
  const canEdit = moduleEditRightIgnoringScope(session, "maintenance") && canWrite(session);

  const stage: RepairStage | undefined =
    sp.stage === "new" || sp.stage === "in_progress" || sp.stage === "done" || sp.stage === "cancelled"
      ? sp.stage
      : undefined;
  // Идентификаторы из адреса — только настоящие uuid: мусор базе не отдаём.
  const vehicleId = sp.vehicle === undefined ? undefined : UUID_RE.test(sp.vehicle) ? sp.vehicle : undefined;
  const orgId = sp.org === undefined ? undefined : UUID_RE.test(sp.org) ? sp.org : undefined;
  const warranty = sp.warranty === "1";
  const filters: RepairFilters = { stage, vehicleId, orgId, warranty: warranty || undefined };
  const anyFilter = Boolean(stage || vehicleId || orgId || warranty);

  const thisYear = Number(todayIn(tz).slice(0, 4));
  const yearParam = sp.year === undefined ? NaN : Number(sp.year);
  const year = Number.isInteger(yearParam) && yearParam >= 2000 && yearParam <= thisYear + 1 ? yearParam : thisYear;

  // Одной волной: список, машины фирмы и (если выбрана машина) её статистика за год.
  const [repairs, vehicles, stats] = await Promise.all([
    getCompanyRepairs(companyId, filters),
    getRepairVehicles(companyId),
    vehicleId ? getVehicleRepairStats(companyId, vehicleId, year) : Promise.resolve(null),
  ]);

  const locations = [...new Map(vehicles.map((v) => [v.organizationId, v.locationLabel])).entries()].map(
    ([id, label]) => ({ id, label }),
  );
  const vehicleOptions = vehicles.map((v) => ({
    id: v.vehicleId,
    label: [v.plateNumber, [v.make, v.model].filter(Boolean).join(" ")].filter(Boolean).join(" · "),
  }));

  // Адрес списка с другим годом: остальные фильтры остаются.
  const yearHref = (y: number) => {
    const q = new URLSearchParams();
    if (stage) q.set("stage", stage);
    if (vehicleId) q.set("vehicle", vehicleId);
    if (orgId) q.set("org", orgId);
    if (warranty) q.set("warranty", "1");
    q.set("year", String(y));
    return `/workshop/repairs?${q.toString()}`;
  };

  const buttons = canEdit && (
    <div className="flex flex-col gap-2 sm:flex-row">
      <Link
        href={`/workshop/repairs?new=1${vehicleId ? `&vehicle=${vehicleId}` : ""}`}
        prefetch={false}
        className="inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl bg-accent px-3 text-sm font-medium text-accent-foreground transition-transform duration-100 active:scale-[0.98]"
      >
        <AppIcon name="plus" className="size-4" />
        {t(locale, "repairAdd")}
      </Link>
      <Link
        href={`/workshop/repairs?recorded=1${vehicleId ? `&vehicle=${vehicleId}` : ""}`}
        prefetch={false}
        className="inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl border border-border bg-card px-3 text-sm font-medium transition-transform duration-100 active:scale-[0.98]"
      >
        <AppIcon name="list" className="size-4" />
        {t(locale, "repairRecordDone")}
      </Link>
    </div>
  );

  return (
    <>
      <RepairFormsSlot
        open={sp.new === "1" ? "new" : sp.recorded === "1" ? "recorded" : null}
        defaultVehicleId={vehicleId}
        vehicles={vehicles}
      />
      {buttons}
      {repairs.length === 0 && !anyFilter ? (
        <div className="rounded-2xl bg-card p-4 text-center shadow-sm">
          <p className="text-sm font-medium">{t(locale, "repairListEmpty")}</p>
          <p className="mt-1 text-sm text-muted-foreground">{t(locale, "repairListEmptyHint")}</p>
        </div>
      ) : (
        <>
          <RepairsFilters vehicles={vehicleOptions} locations={locations} />
          {stats && (
            <VehicleRepairStatsCard stats={stats} locale={locale} yearHref={yearHref} />
          )}
          {repairs.length === 0 ? (
            <div className="rounded-2xl bg-card p-4 text-center shadow-sm">
              <p className="text-sm text-muted-foreground">{t(locale, "repairFilterNone")}</p>
              <Link
                href="/workshop/repairs"
                replace
                prefetch={false}
                className="mt-2 inline-flex min-h-11 items-center text-sm font-medium text-accent"
              >
                {t(locale, "repairFilterReset")}
              </Link>
            </div>
          ) : (
            <RepairsBoard repairs={repairs} locale={locale} tz={tz} showLocation={locations.length > 1} />
          )}
        </>
      )}
    </>
  );
}

async function PlanTab({ session, readOnly }: { session: OrgSessionContext; readOnly: boolean }) {
  const supabase = await createClient();
  const companyId = workshopCompanyId(session);
  const orgIds = session.depots.map((d) => d.id);

  // Волной, не ступенями: три независимых запроса (правило AGENTS.md).
  const [{ data: items }, { data: vehicles }, { data: points }] = await Promise.all([
    readAll<ServicePlanItem>((from, to) =>
      supabase.from("service_plan_items").select("*").eq("company_id", companyId).order("make").range(from, to),
    ),
    readAll<PlanVehicle>((from, to) =>
      supabase
        .from("vehicles")
        .select("id, fleet_number, make, model, year, current_odometer")
        .in("organization_id", orgIds)
        .eq("is_archived", false)
        .order("fleet_number")
        .range(from, to),
    ),
    readAll<VehicleServicePoint>((from, to) =>
      supabase.from("vehicle_service_points").select("*").eq("company_id", companyId).order("vehicle_id").range(from, to),
    ),
  ]);

  return (
    <fieldset disabled={readOnly} className="contents">
      <ServicePlanBoard
        items={items ?? []}
        vehicles={vehicles ?? []}
        points={points ?? []}
        today={todayIn(session.organization.timezone)}
        locale={resolveLocale(session.profile?.locale)}
        // Уровень «просмотр» видит регламент, но не получает рабочих полей (B3):
        // иначе ввод пробега уходил в отказ, которого человек не видел.
        canEdit={canEditModule(session, "maintenance")}
      />
    </fieldset>
  );
}
