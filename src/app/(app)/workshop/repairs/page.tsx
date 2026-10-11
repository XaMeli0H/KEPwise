// src/app/(app)/workshop/repairs/page.tsx — ремонты фирмы и регламент обслуживания.
//
// Ремонты живут только здесь (спек Веркштата §3.2): список всей фирмы независимо от
// активной локации, вкладка «Регламент» (?tab=plan) — прежний ServicePlanBoard.
import Link from "next/link";
import { redirect } from "next/navigation";
import { homePath } from "@/lib/auth/home";
import { canWrite, getSessionContext, type OrgSessionContext } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { readAll } from "@/lib/supabase/paged";
import { resolveLocale, t, tFormat } from "@/lib/i18n/messages";
import { todayIn } from "@/lib/i18n/datetime";
import {
  getCompanyRepairs,
  getRepairVehicles,
  getVehicleRepairStats,
  type RepairFilters,
} from "@/lib/maintenance/query";
import { workshopPageRights } from "@/lib/workshop/require-server";
import { capDone, repairsHref } from "@/lib/workshop/repairs-list";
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
  all?: string;
  new?: string;
  recorded?: string;
};

type PlanVehicle = VehicleLite & { fleet_number: string };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function WorkshopRepairsPage({ searchParams }: { searchParams: Promise<SP> }) {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");

  const org = session as OrgSessionContext;
  const locale = resolveLocale(session.profile?.locale);
  const [sp, rights] = await Promise.all([searchParams, workshopPageRights(org)]);
  if (!rights.view) redirect(homePath(session));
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
        <PlanTab session={org} companyId={rights.companyId} canEdit={rights.edit} readOnly={readOnly} />
      ) : (
        <RepairsTab session={org} sp={sp} companyId={rights.companyId} canEdit={rights.edit} />
      )}
    </div>
  );
}

async function RepairsTab({
  session,
  sp,
  companyId,
  canEdit,
}: {
  session: OrgSessionContext;
  sp: SP;
  companyId: string;
  canEdit: boolean;
}) {
  const locale = resolveLocale(session.profile?.locale);
  const tz = session.organization.timezone;

  const stage: RepairStage | undefined =
    sp.stage === "new" || sp.stage === "in_progress" || sp.stage === "done" || sp.stage === "cancelled"
      ? sp.stage
      : undefined;
  // Идентификаторы из адреса — только настоящие uuid: мусор базе не отдаём.
  const vehicleParam = sp.vehicle === undefined ? undefined : UUID_RE.test(sp.vehicle) ? sp.vehicle : undefined;
  const orgParam = sp.org === undefined ? undefined : UUID_RE.test(sp.org) ? sp.org : undefined;
  const warranty = sp.warranty === "1";
  const showAll = sp.all === "1";

  const thisYear = Number(todayIn(tz).slice(0, 4));
  const yearParam = sp.year === undefined ? NaN : Number(sp.year);
  const year = Number.isInteger(yearParam) && yearParam >= 2000 && yearParam <= thisYear + 1 ? yearParam : thisYear;

  // Одной волной: список, машины фирмы и (если выбрана машина) её статистика за год.
  // Список и статистика берут id из адреса как есть; устаревший id даёт пустой результат,
  // а в фильтре ниже показывается «все» (значение сверяется со списком машин и локаций).
  const filters: RepairFilters = {
    stage,
    vehicleId: vehicleParam,
    orgId: orgParam,
    warranty: warranty || undefined,
  };
  const [firstRepairs, vehicles, stats0] = await Promise.all([
    getCompanyRepairs(companyId, filters),
    getRepairVehicles(companyId),
    vehicleParam ? getVehicleRepairStats(companyId, vehicleParam, year) : Promise.resolve(null),
  ]);

  const locations = [...new Map(vehicles.map((v) => [v.organizationId, v.locationLabel])).entries()].map(
    ([id, label]) => ({ id, label }),
  );
  // Разобранное значение: чего нет среди вариантов — «все», а не пустой контрол.
  const vehicleId = vehicles.some((v) => v.vehicleId === vehicleParam) ? vehicleParam : undefined;
  const orgId = locations.some((l) => l.id === orgParam) ? orgParam : undefined;
  const anyFilter = Boolean(stage || vehicleId || orgId || warranty);
  // Устаревший id в адресе не фильтрует: контрол показывает «все», и список тоже полный.
  const stale = (vehicleParam && !vehicleId) || (orgParam && !orgId);
  const allRepairs = stale
    ? await getCompanyRepairs(companyId, { stage, vehicleId, orgId, warranty: warranty || undefined })
    : firstRepairs;
  const stats = vehicleId ? stats0 : null;
  const { shown: repairs, hidden } = capDone(allRepairs, { all: showAll, vehicleFiltered: Boolean(vehicleId) });
  const sameParams = { stage, vehicle: vehicleId, org: orgId, warranty: warranty && "1" };
  const vehicleOptions = vehicles.map((v) => ({
    id: v.vehicleId,
    label: [v.plateNumber, [v.make, v.model].filter(Boolean).join(" ")].filter(Boolean).join(" · "),
  }));

  // Адрес списка с другим годом: остальные фильтры остаются.
  const yearHref = (y: number) => repairsHref({ ...sameParams, year: String(y) });
  // Машина из ссылки карточки: ремонтов у неё может ещё не быть — это не «фильтр ничего не нашёл».
  const vehicleWithoutRepairs = Boolean(vehicleId) && repairs.length === 0 && !stage && !orgId && !warranty;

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
      {vehicleWithoutRepairs ? (
        <div className="rounded-2xl bg-card p-4 text-center shadow-sm">
          <p className="text-sm text-muted-foreground">{t(locale, "repairVehicleNone")}</p>
          {canEdit && (
            <Link
              href={`/workshop/repairs?new=1&vehicle=${vehicleId}`}
              prefetch={false}
              className="mt-2 inline-flex min-h-11 items-center gap-2 text-sm font-medium text-accent"
            >
              <AppIcon name="plus" className="size-4" />
              {t(locale, "repairAdd")}
            </Link>
          )}
          <Link
            href="/workshop/repairs"
            replace
            prefetch={false}
            className="mt-1 flex min-h-11 items-center justify-center text-sm text-muted-foreground"
          >
            {t(locale, "repairFilterReset")}
          </Link>
        </div>
      ) : repairs.length === 0 && !anyFilter ? (
        <div className="rounded-2xl bg-card p-4 text-center shadow-sm">
          <p className="text-sm font-medium">{t(locale, "repairListEmpty")}</p>
          <p className="mt-1 text-sm text-muted-foreground">{t(locale, "repairListEmptyHint")}</p>
        </div>
      ) : (
        <>
          <RepairsFilters
            vehicles={vehicleOptions}
            locations={locations}
            stage={stage ?? ""}
            vehicle={vehicleId ?? ""}
            org={orgId ?? ""}
            warranty={warranty}
          />
          {stats && !vehicleWithoutRepairs && (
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
          {hidden > 0 && (
            <Link
              href={repairsHref({ ...sameParams, all: "1" })}
              replace
              prefetch={false}
              className="flex min-h-11 items-center justify-center text-sm font-medium text-accent"
            >
              {tFormat(locale, "repairShowAll", { n: allRepairs.length })}
            </Link>
          )}
        </>
      )}
    </>
  );
}

/** Чтение, которое не прячет сбой за пустым списком: ошибка поднимается к границе ошибок. */
function must<T>(what: string, r: { data: T | null; error: { message: string } | null }): T {
  if (r.error) throw new Error(`workshop plan ${what}: ${r.error.message}`);
  return r.data ?? ([] as T);
}

async function PlanTab({
  session,
  companyId,
  canEdit,
  readOnly,
}: {
  session: OrgSessionContext;
  companyId: string;
  canEdit: boolean;
  readOnly: boolean;
}) {
  const supabase = await createClient();
  const orgIds = session.depots.map((d) => d.id);

  // Волной, не ступенями: три независимых запроса (правило AGENTS.md).
  const [itemsRes, vehiclesRes, pointsRes] = await Promise.all([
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

  const items = must("items", itemsRes);
  const vehicles = must("vehicles", vehiclesRes);
  const points = must("points", pointsRes);

  return (
    <fieldset disabled={readOnly} className="contents">
      <ServicePlanBoard
        items={items}
        vehicles={vehicles}
        points={points}
        today={todayIn(session.organization.timezone)}
        locale={resolveLocale(session.profile?.locale)}
        // Уровень «просмотр» видит регламент, но не получает рабочих полей (B3):
        // иначе ввод пробега уходил в отказ, которого человек не видел.
        canEdit={canEdit}
      />
    </fieldset>
  );
}
