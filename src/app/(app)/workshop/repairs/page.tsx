// src/app/(app)/workshop/repairs/page.tsx — ремонты фирмы и регламент обслуживания.
//
// Ремонты живут только здесь (спек Веркштата §3.2): список всей фирмы независимо от
// активной локации, вкладка «Регламент» (?tab=plan) — прежний ServicePlanBoard.
import Link from "next/link";
import { redirect } from "next/navigation";
import { homePath } from "@/lib/auth/home";
import { canWrite, getSessionContext, hasModuleAccess, type OrgSessionContext } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { readAll } from "@/lib/supabase/paged";
import { isUuid } from "@/lib/fuel-audit/validate";
import { compareFleetNumbers } from "@/lib/fleet/sort";
import { resolveLocale, t, tFormat } from "@/lib/i18n/messages";
import { todayIn } from "@/lib/i18n/datetime";
import {
  getCompanyRepairs,
  getRepairPresence,
  getRepairVehicles,
  getVehicleRepairStats,
  repairPickerVehicles,
  type RepairFilters,
} from "@/lib/maintenance/query";
import { workshopPageRights } from "@/lib/workshop/require-server";
import { manyLocations, vehicleSubLabel } from "@/lib/workshop/overview";
import { capDone, repairsHref, repairsListView } from "@/lib/workshop/repairs-list";
import type { RepairStage } from "@/lib/workshop/repair-stage";
import type { VehicleLite } from "@/lib/workshop/service-plan";
import { AppIcon } from "@/components/ui/app-icon";
import { RepairDeletedBanner } from "@/components/workshop/repair-deleted-banner";
import { RepairFormsSlot } from "@/components/workshop/repair-forms-slot";
import { RepairsBoard } from "@/components/workshop/repairs-board";
import { RepairsFilters } from "@/components/workshop/repairs-filters";
import { ServicePlanBoard } from "@/components/workshop/service-plan-board";
import { VehicleRepairStatsCard } from "@/components/workshop/vehicle-repair-stats";
import type { ServicePlanItem, VehicleServicePoint } from "@/types/database";
import { loadOdometerPrefills } from "@/lib/telematics/odometer-prefill-server";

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

type PlanVehicle = VehicleLite & { fleet_number: string; sub_label?: string };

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
      {/* Ремонт удалили из его карточки, а часть пунктов регламента не откатилась — список причин здесь. */}
      {!planTab && <RepairDeletedBanner />}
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
  const vehicleParam = sp.vehicle === undefined || !isUuid(sp.vehicle) ? undefined : sp.vehicle;
  const orgParam = sp.org === undefined || !isUuid(sp.org) ? undefined : sp.org;
  const warranty = sp.warranty === "1";
  const showAll = sp.all === "1";

  const today = todayIn(tz);
  const thisYear = Number(today.slice(0, 4));
  const yearParam = sp.year === undefined ? NaN : Number(sp.year);
  const yearValid = Number.isInteger(yearParam) && yearParam >= 2000 && yearParam <= thisYear + 1;
  const year = yearValid ? yearParam : thisYear;

  // Одной волной: список, машины фирмы, счёт отменённых и (если выбрана машина) её статистика
  // за год. Список и статистика берут id из адреса как есть; устаревший id даёт пустой результат,
  // а в фильтре ниже показывается «все» (значение сверяется со списком машин и локаций).
  // «На гарантии» — гарантия на работу ещё действует сегодня (а не отметка «работу не оплачивали»).
  const warrantyValidOn = warranty ? today : undefined;
  const filters: RepairFilters = { stage, vehicleId: vehicleParam, orgId: orgParam, warrantyValidOn };
  // Машины читаются один раз: список ремонтов берёт то же чтение, а не зовёт функцию базы снова.
  const fleet = getRepairVehicles(companyId);
  const [firstRepairs, vehicles, stats0, firstPresence] = await Promise.all([
    getCompanyRepairs(companyId, filters, fleet),
    fleet,
    vehicleParam ? getVehicleRepairStats(companyId, vehicleParam, year) : Promise.resolve(null),
    getRepairPresence(companyId, { vehicleId: vehicleParam, orgId: orgParam }),
  ]);

  const locations = [...new Map(vehicles.map((v) => [v.organizationId, v.locationLabel])).entries()].map(
    ([id, label]) => ({ id, label }),
  );
  // Разобранное значение: чего нет среди вариантов — «все», а не пустой контрол.
  const vehicleId = vehicles.some((v) => v.vehicleId === vehicleParam) ? vehicleParam : undefined;
  const orgId = locations.some((l) => l.id === orgParam) ? orgParam : undefined;
  // Устаревший id в адресе не фильтрует: контрол показывает «все», и список тоже полный.
  const stale = (vehicleParam && !vehicleId) || (orgParam && !orgId);
  const [allRepairs, presence] = stale
    ? await Promise.all([
        getCompanyRepairs(companyId, { stage, vehicleId, orgId, warrantyValidOn }, fleet),
        getRepairPresence(companyId, { vehicleId, orgId }),
      ])
    : [firstRepairs, firstPresence];
  const stats = vehicleId ? stats0 : null;
  const { shown: repairs, hidden, done } = capDone(allRepairs, { all: showAll, vehicleFiltered: Boolean(vehicleId) });
  // Итог месяца считается по ВСЕМ завершённым, а не по показанным 50: иначе месяц, на который
  // пришёлся срез, выдавал бы «3 · 450 €» за итог при настоящих 12 ремонтах.
  const doneMonths: Record<string, { count: number; total: number }> = {};
  for (const r of allRepairs) {
    if (r.status !== "done") continue;
    const m = (doneMonths[r.occurred_on.slice(0, 7)] ??= { count: 0, total: 0 });
    m.count += 1;
    m.total += r.total;
  }
  // Год и «показать все» переживают друг друга: смена года не сворачивает список, а
  // «Показать все» не сбрасывает выбранный год.
  const sameParams = {
    stage,
    vehicle: vehicleId,
    org: orgId,
    warranty: warranty && "1",
    year: yearValid && vehicleId ? String(year) : undefined,
    all: showAll && "1",
  };
  const vehicleOptions = vehicles.map((v) => ({
    id: v.vehicleId,
    label: [v.plateNumber, [v.make, v.model].filter(Boolean).join(" ")].filter(Boolean).join(" · "),
  }));

  // Адрес списка с другим годом: остальные фильтры остаются.
  const yearHref = (y: number) => repairsHref({ ...sameParams, year: String(y) });
  // Формы открываются поверх тех же фильтров: «Отмена» вернёт к этому же списку (closeFormHref).
  // Что на месте списка: пусто у фирмы, пусто у машины из ссылки карточки или фильтры со списком.
  // Отменённые считаются отдельно — список без фильтра этапа их не показывает.
  const { view, cancelledLink, onlyCancelled } = repairsListView({
    shown: repairs.length,
    anyInCompany: presence.any,
    cancelled: presence.cancelled,
    stage,
    vehicleFiltered: Boolean(vehicleId),
    orgFiltered: Boolean(orgId),
    warranty,
  });
  const vehicleWithoutRepairs = view === "vehicle_empty";

  const buttons = canEdit && (
    <div className="flex flex-col gap-2 sm:flex-row">
      <Link
        href={repairsHref({ ...sameParams, new: "1" })}
        prefetch={false}
        className="inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl bg-accent px-3 text-sm font-medium text-accent-foreground transition-transform duration-100 active:scale-[0.98]"
      >
        <AppIcon name="plus" className="size-4" />
        {t(locale, "repairAdd")}
      </Link>
    </div>
  );

  return (
    <>
      <RepairFormsSlot
        open={sp.new === "1" ? "new" : null}
        defaultVehicleId={vehicleId}
        vehicles={vehicles}
      />
      {buttons}
      {vehicleWithoutRepairs ? (
        <div className="rounded-2xl bg-card p-4 text-center shadow-sm">
          <p className="text-sm text-muted-foreground">{t(locale, "repairVehicleNone")}</p>
          {/* «Добавить ремонт» уже стоит кнопкой выше (с этой же машиной) — второй раз не рисуем. */}
          <Link
            href="/workshop/repairs"
            prefetch={false}
            className="mt-1 flex min-h-11 items-center justify-center text-sm text-muted-foreground"
          >
            {t(locale, "repairFilterReset")}
          </Link>
        </div>
      ) : view === "empty" ? (
        <div className="rounded-2xl bg-card p-4 text-center shadow-sm">
          <p className="text-sm font-medium">{t(locale, "repairListEmpty")}</p>
          {/* Зовём к кнопкам только того, у кого они есть: наблюдателю и фирме «только чтение» — без призыва. */}
          {canEdit && <p className="mt-1 text-sm text-muted-foreground">{t(locale, "repairListEmptyHint")}</p>}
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
              <p className="text-sm text-muted-foreground">
                {t(locale, onlyCancelled ? "repairListOnlyCancelled" : "repairFilterNone")}
              </p>
              {!onlyCancelled && (
                <Link
                  href="/workshop/repairs"
                  replace
                  prefetch={false}
                  className="mt-2 inline-flex min-h-11 items-center text-sm font-medium text-accent"
                >
                  {t(locale, "repairFilterReset")}
                </Link>
              )}
            </div>
          ) : (
            <RepairsBoard
              repairs={repairs}
              locale={locale}
              tz={tz}
              today={today}
              showLocation={locations.length > 1}
              expandClosed={stage === "done" || stage === "cancelled" || warranty || Boolean(vehicleId)}
              doneTotal={done}
              doneMonths={doneMonths}
            />
          )}
          {hidden > 0 && (
            <Link
              href={repairsHref({ ...sameParams, all: "1" })}
              replace
              prefetch={false}
              className="flex min-h-11 items-center justify-center text-sm font-medium text-accent"
            >
              {tFormat(locale, "repairShowAll", { n: done })}
            </Link>
          )}
          {/* Отменённые в общий список не входят — без этой строки до них не добраться. */}
          {cancelledLink && (
            <Link
              href={repairsHref({ stage: "cancelled", vehicle: vehicleId, org: orgId })}
              replace
              prefetch={false}
              className="flex min-h-11 items-center justify-center text-sm text-muted-foreground"
            >
              {tFormat(locale, "repairCancelledCount", { n: presence.cancelled })}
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

  // Волной, не ступенями: три независимых запроса (правило AGENTS.md). Машины — функцией
  // мастерской, а не из `vehicles`: мастер из другого депо таблицу машин читает только по
  // своим локациям и видел бы в регламенте часть парка (а точки — по всей фирме).
  const [itemsRes, { fleet, prefills }, pointsRes] = await Promise.all([
    readAll<ServicePlanItem>((from, to) =>
      supabase.from("service_plan_items").select("*").eq("company_id", companyId).order("make").range(from, to),
    ),
    // Показание трекера — цепочкой за машинами, внутри волны; только тем, кто может записать точку.
    getRepairVehicles(companyId).then(async (fleet) => ({
      fleet,
      prefills: canEdit
        ? await loadOdometerPrefills(
            session.organization,
            repairPickerVehicles(fleet).map((v) => ({ id: v.vehicleId, currentOdometer: v.currentOdometer })),
          )
        : {},
    })),
    readAll<VehicleServicePoint>((from, to) =>
      supabase.from("vehicle_service_points").select("*").eq("company_id", companyId).order("vehicle_id").range(from, to),
    ),
  ]);

  const items = must("items", itemsRes);
  // Архивные (они приходят ради подписи в списке ремонтов) в регламент не идут. Подпись
  // строки — госномер: номер парка уникален в депо, а не в фирме, и один список на фирму
  // показал бы две «четвёрки». Номер парка и депо идут рядом (255), чтобы машину узнали
  // так же, как её зовут в «Автопарке».
  const many = manyLocations(fleet);
  const vehicles: PlanVehicle[] = repairPickerVehicles(fleet)
    .map((v) => ({
      id: v.vehicleId,
      fleet_number: v.plateNumber,
      sub_label: vehicleSubLabel(v, many),
      make: v.make,
      model: v.model,
      year: v.year,
      current_odometer: v.currentOdometer,
    }))
    .sort((a, b) => compareFleetNumbers(a.fleet_number, b.fleet_number));
  const points = must("points", pointsRes);
  const boardVehicles = vehicles.map((v) => ({ ...v, prefill: prefills[v.id] }));

  return (
    <fieldset disabled={readOnly} className="contents">
      <ServicePlanBoard
        items={items}
        vehicles={boardVehicles}
        points={points}
        today={todayIn(session.organization.timezone)}
        locale={resolveLocale(session.profile?.locale)}
        timezone={session.organization.timezone}
        // Уровень «просмотр» видит регламент, но не получает рабочих полей (B3):
        // иначе ввод пробега уходил в отказ, которого человек не видел.
        canEdit={canEdit}
        canOpenFleet={hasModuleAccess(session, "fleet")}
      />
    </fieldset>
  );
}
