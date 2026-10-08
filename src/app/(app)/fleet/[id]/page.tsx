import Link from "next/link";
import { homePath } from "@/lib/auth/home";
import { AppIcon } from "@/components/ui/app-icon";
import { CardBlock, CardColumns } from "@/components/layout/card-columns";
import { CardToc, type CardTocItem } from "@/components/layout/card-toc";
import { redirect, notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getSessionContext, hasModuleAccess, canEditModule, canWrite, isAdmin } from "@/lib/auth/session";
import { VehicleForm } from "@/components/fleet/vehicle-form";
import { MakeLogo } from "@/components/fleet/make-logo";
import { FuelBadge } from "@/components/fleet/fuel-badge";
import { StageBadge } from "@/components/fleet/stage-badge";
import { Button } from "@/components/ui/button";
import { ArchiveVehicleButton } from "@/components/fleet/archive-vehicle-button";
import { getDriverOccupancy } from "@/lib/fleet/occupancy";
import { RepairForm } from "@/components/maintenance/repair-form";
import { VehicleActionsMenu } from "@/components/fleet/vehicle-actions-menu";
import { canViewVehicleDamage } from "@/lib/fleet/damage-rights";
import { MoveToLocation } from "@/components/locations/move-to-location";
import { TransferSheet } from "@/components/linked/transfer-sheet";
import { PastHistory } from "@/components/linked/past-history";
import { OtherCompanyRecord } from "@/components/linked/other-company-record";
import { findRecordOrg, loadPastHistory } from "@/lib/linked/history-server";
import { transferredAway } from "@/lib/linked/logic";
import { transferTargets } from "@/lib/actions/company-transfers";
import { VehicleStatusSheet } from "@/components/fleet/vehicle-status-sheet";
import { getVehicleTasks } from "@/lib/vehicle-tasks/query";
import { visibleVehicleTasks } from "@/lib/vehicle-tasks/visible";
import { ArchivedVehicleActions } from "@/components/fleet/archived-vehicle-actions";
import { VehicleTasksSection } from "@/components/fleet/vehicle-tasks-section";
import { VehicleDocumentsSection } from "@/components/fleet/vehicle-documents-section";
import { VehicleKeyTiles } from "@/components/fleet/vehicle-key-tiles";
import { formatKm, serviceTone, vehicleKeyTiles } from "@/lib/fleet/key-tiles";
import { FocusScreen } from "@/components/ui/focus-screen";
import { VehicleCoverage } from "@/components/insurance/vehicle-coverage";
import { VehicleServicePlan, servicePlanShown } from "@/components/workshop/vehicle-service-plan";
import { todayIn, formatDate } from "@/lib/i18n/datetime";
import { loadDriversAway } from "@/lib/fleet/driver-away-server";
import type { DriverAway } from "@/lib/fleet/driver-away";
import { driverAwayText } from "@/lib/fleet/driver-away-text";
import { coverageForVehicle } from "@/lib/insurance/coverage";
import { VehicleHistorySection } from "@/components/fleet/vehicle-history-section";
import { HandoverHistorySection } from "@/components/fleet/handover-history-section";
import { getHandoverHistory } from "@/lib/fleet/handover-history";
import { getVehicleHistory } from "@/lib/fleet/history";
import { getVehicleRepairs } from "@/lib/maintenance/query";
import { RepairsList } from "@/components/maintenance/repairs-list";
import { BarChart } from "@/components/ui/bar-chart";
import { StatTable } from "@/components/ui/stat-table";
import { PERIODS, DEFAULT_PERIOD, isPeriod, periodRange, monthLabel, type Period } from "@/lib/period";
import { t, tFormat, resolveLocale } from "@/lib/i18n/messages";
import { hasServiceBase } from "@/lib/maintenance/calc";
import { getSignedUrls } from "@/lib/storage/client";
import { employeePhotoSignedUrls } from "@/lib/personnel/sick-notes-server";
import { STORAGE_BUCKETS } from "@/lib/storage/paths";
import type { InsurancePolicy, Vehicle, VehicleDocument, VehicleHealth } from "@/types/database";
import { resolveVehicleStage, STAGE_LABEL_KEY } from "@/lib/fleet/stage";
import { fineBucket, type FineStatusInput } from "@/lib/incidents/fine-status";
import { getServicePlanItems, getVehicleServicePoints } from "@/lib/workshop/plan-query";
import { getVehicleFxDue } from "@/lib/inspection/extinguisher-query";
import { fxDaysLeft, fxTone, formatDueMonth } from "@/lib/inspection/extinguisher";
import { recordInOtherDepot } from "@/lib/locations/record-elsewhere";
import { RecordElsewhere } from "@/components/locations/record-elsewhere";

const PERIOD_LABEL: Record<Period, string> = {
  month: "periodMonth",
  quarter: "periodQuarter",
  year: "periodYear",
  all: "periodAll",
};

/** Сотрудник в этой странице нужен только как ссылка: подпись, аватар. */
type EmployeeRef = { id: string; full_name: string; photo_path: string | null };

export default async function VehicleDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ add?: string; edit?: string; tab?: string; rtab?: string; period?: string; year?: string; breakdown?: string; move?: string; status?: string; transfer?: string }>;
}) {
  const { id } = await params;
  const sp = await searchParams;
  const showAddTask = sp.add === "task";
  const showAddDoc = sp.add === "doc";
  const showEdit = sp.edit === "1";
  const showBreakdown = sp.breakdown === "1";
  const tab = sp.tab === "repairs" ? "repairs" : "vehicle";
  const rtab = sp.rtab === "stats" ? "stats" : "log";
  const period = isPeriod(sp.period) ? sp.period : DEFAULT_PERIOD;
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  // Мастер цеха с правом только «Мастерская» тоже открывает карточку: пакет
  // обслуживания и гарантия правятся здесь, а не на отдельном экране (12.09).
  if (!hasModuleAccess(session, "fleet") && !hasModuleAccess(session, "maintenance")) {
    redirect(homePath(session));
  }
  // Права на редактирование (иначе — только просмотр, кнопки скрыты).
  const canEditFleetRight = canEditModule(session, "fleet");
  const canEditMaint = canEditModule(session, "maintenance");
  const canEditDocs = canEditFleetRight || canEditMaint;
  // Экран повреждений открыт и зрителю (28.09) — только для чтения, с актами и PDF.
  const canSeeDamage = canViewVehicleDamage(session);
  // Перемещение между локациями (132): владелец/админ компании, локаций больше одной.
  // Под read-only подпиской переезд закрыт, как и любая запись (панель по ?move=1 тоже).
  const canMove = isAdmin(session) && canWrite(session) && session.depots.length > 1;

  const supabase = await createClient();
  const orgId = session.organization.id;
  // Ремонты читает только право «Мастерская» (RLS). Без него вкладка сказала бы
  // «ремонтов нет» там, где их десять (M3, 27.09), — поэтому ни вкладки, ни запроса.
  const canSeeRepairs = isAdmin(session) || hasModuleAccess(session, "maintenance");
  const companyId = session.company?.id ?? orgId;
  // Штрафы машины видит только право «ДТП и штрафы»: без него строки не читаются
  // (RLS), и счётчик показал бы ноль там, где штрафов три. Поэтому не строка с
  // нулём, а отсутствие строки (спек § 6, находка A2).
  const canSeeIncidents = isAdmin(session) || hasModuleAccess(session, "incidents");
  // Чем застрахована машина: свой полис, а если его нет — флотский.
  // Заводят полисы в разделе «Страховки», здесь только показываем.
  // Без права на страховки полисы не прочитать (RLS), и блок покрытия сказал бы
  // «полиса нет» там, где он есть, — просто не показываем его такому человеку.
  const canSeeInsurance = isAdmin(session) || hasModuleAccess(session, "insurance");
  // Передачи: RLS актов пускает только «Автопарк» — механику с одной «Мастерской»
  // блок отвечал бы «Передач пока не было», а оглавление обещало пункт (R-2, 04.10).
  const canSeeHandovers = isAdmin(session) || hasModuleAccess(session, "fleet");
  const locale = resolveLocale(session.profile?.locale);

  // ОДНОЙ волной всё, что зависит только от id машины (M9, 27.09): раньше карточка
  // ждала девять запросов ступенями, и каждая ступень — это круг до базы.
  const [
    { data: vehicle },
    { data: health },
    { data: employees },
    occupiedBy,
    tasks,
    { data: vehicleDocs },
    planItems,
    planPoints,
    { data: fineRows, error: finesError },
    { count: accidentCount, error: accidentsError },
    { data: policyRows },
    handovers,
    history,
    repairsData,
    fxDue,
    transferOptions,
    pastHistory,
  ] = await Promise.all([
    supabase.from("vehicles").select("*").eq("id", id).eq("organization_id", orgId).maybeSingle(),
    supabase.from("vehicle_health").select("*").eq("id", id).maybeSingle(),
    // Только id и имя — строки уходят в клиентский VehicleForm (см. scheduling).
    supabase
      .from("employees")
      .select("id, full_name, photo_path")
      .eq("organization_id", orgId)
      .eq("is_active", true),
    getDriverOccupancy(orgId, id),
    getVehicleTasks(orgId, id),
    supabase
      .from("vehicle_documents")
      .select("*")
      .eq("vehicle_id", id)
      .eq("organization_id", orgId)
      .order("created_at"),
    getServicePlanItems(companyId),
    getVehicleServicePoints(companyId, id),
    // Считаем открытые письма по самим строкам, а не `count`: «открыт» — это не
    // колонка, а вывод из дат (fineBucket). Потолок в 500 последних штрафов на
    // одну машину здесь щедрый: столько писем на один номер не приходит и за
    // десять лет, а без границы сторож растущих таблиц не пустит.
    canSeeIncidents
      ? supabase
          .from("fines")
          .select("id, voided_at, paid_on, appealed_on, forwarded_on, driver_id, driver_unresolved")
          .eq("organization_id", orgId)
          .eq("vehicle_id", id)
          .order("occurred_at", { ascending: false })
          .range(0, 499)
      : Promise.resolve({ data: null, error: null }),
    // ДТП машины — чистым `count` без строк: в карточке нужно только число, а
    // данные второй стороны на этот экран не выносятся вовсе. Помеченные
    // ошибочными не считаем: они остаются в истории, но из счётчиков выпадают.
    canSeeIncidents
      ? supabase
          .from("accidents")
          .select("id", { count: "exact", head: true })
          .eq("organization_id", orgId)
          .eq("vehicle_id", id)
          .is("voided_at", null)
      : Promise.resolve({ count: null, error: null }),
    canSeeInsurance
      ? supabase
          .from("insurance_policies")
          .select("*")
          .eq("organization_id", orgId)
          .in("scope", ["fleet", "vehicle"])
      : Promise.resolve({ data: null }),
    canSeeHandovers ? getHandoverHistory(orgId, { vehicleId: id }) : Promise.resolve([]),
    // История внизу карточки — только на вкладке «Авто» (на «Ремонтах» не нужна).
    tab === "vehicle" ? getVehicleHistory(orgId, id, locale, session.organization.timezone) : Promise.resolve(null),
    tab === "repairs" && canSeeRepairs ? getVehicleRepairs(orgId, id) : Promise.resolve(null),
    // Огнетушитель (211): срок — из обходов; мастер без права на них получит null.
    getVehicleFxDue(orgId, id).catch(() => null),
    // Куда можно передать (связанные фирмы): сбой чтения не должен ронять карточку —
    // пункта «Передать в фирму…» просто не будет.
    canEditFleetRight ? transferTargets("vehicle").catch(() => []) : Promise.resolve([]),
    // «Прошлая история» (связанные фирмы): отрезки из журнала передач. Сбой чтения —
    // пустой блок, а не упавшая карточка (loadPastHistory сам глотает ошибку).
    loadPastHistory("vehicle", id),
  ]);

  if (!vehicle) {
    // «Все локации» (/qa 08.10, U2): машина в другой СВОЕЙ локации (вкладка
    // осталась от прежней локации) — не голое «не найдено», а переход туда.
    // Только депо из session.depots; чужие фирмы («Связанные фирмы») — своим
    // отдельным блоком ниже.
    const elsewhere = await recordInOtherDepot(supabase, "vehicles", id, session);
    if (elsewhere) {
      return (
        <RecordElsewhere
          locale={locale}
          depot={elsewhere}
          path={`/fleet/${id}`}
          back={hasModuleAccess(session, "fleet") ? { href: "/fleet", label: t(locale, "backToFleet") } : { href: homePath(session), label: t(locale, "backToHome") }}
        />
      );
    }
    // Связанные фирмы: машина в ДРУГОЙ фирме, где человек — активный член, —
    // вопрос «переключиться?». Лишний запрос — только на ветке «не найдено».
    const other = await findRecordOrg("vehicle", id);
    if (other && other.orgId !== orgId) {
      return (
        <OtherCompanyRecord
          kind="vehicle"
          recordId={id}
          companyName={other.companyName}
          placeName={other.placeName}
          currentName={session.company?.name ?? session.organization.name}
          homeHref={homePath(session)}
        />
      );
    }
    notFound();
  }
  const v = vehicle as Vehicle;
  const h = health as VehicleHealth | null;
  // Архивная машина — только для чтения (L2, 27.09): статус, поломка, пробег и
  // задачи у выведенной из парка машины не меняют; вернуть её — кнопкой ниже.
  const canEditFleet = canEditFleetRight && !v.is_archived;
  // Архивная карточка машины, переданной в связанную фирму (не возвращённой): пометка
  // «Передана в фирму …» вместо «В архиве» и «Defekt», без «Вернуть в парк» и «Удалить
  // навсегда» — объект жив у получателя, вернуть его можно только обратной передачей
  // (страж базы company_transfer_lock держит это и без экрана).
  const awayTo = v.is_archived ? transferredAway(pastHistory, id) : null;

  // Не посчитали — говорим «—», а не «0 открытых»: ноль читается как факт
  // «штрафов нет», и человек на него сошлётся.
  const openFines = finesError
    ? "—"
    : String(((fineRows as FineStatusInput[] | null) ?? []).filter((f) => fineBucket(f) !== "closed").length);
  // То же правило для ДТП: не посчитали — «—», а не «0».
  const accidentsLabel = accidentsError ? "—" : String(accidentCount ?? 0);

  const coverage = coverageForVehicle(
    ((policyRows as InsurancePolicy[] | null) ?? []).map((p) => ({ ...p })),
    id,
  );
  // Пояс фирмы, не UTC: с полуночи до двух ночи по Берлину UTC — это вчера.
  const today = todayIn(session.organization.timezone);
  const docFilePaths = ((vehicleDocs as VehicleDocument[] | null) ?? [])
    .map((d) => d.file_path)
    .filter((p): p is string => !!p);

  const driver = v.assigned_employee_id
    ? (employees as EmployeeRef[] | null)?.find(
        (e) => e.id === v.assigned_employee_id,
      ) ?? null
    : null;
  const driverName = driver?.full_name ?? null;

  // Вторая (последняя) волна — то, что зависит от машины и водителя.
  // Тур машины НЕ хранится на машине — подтягивается от закреплённого водителя
  // (водитель — якорь: сменил машину — тур и индекс уехали с ним).
  const [{ data: replacement }, { data: driverTours }, signedUrls, driverPhotoUrls, away] = await Promise.all([
    v.replacement_suggested_vehicle_id
      ? supabase
          .from("vehicles")
          .select("fleet_number, plate_number, make, model")
          .eq("id", v.replacement_suggested_vehicle_id)
          .eq("organization_id", orgId)
          .maybeSingle()
      : Promise.resolve({ data: null }),
    driver
      ? supabase
          .from("tours")
          .select("tour_number, zone")
          .eq("organization_id", orgId)
          .eq("assigned_employee_id", driver.id)
          .eq("is_active", true)
          .order("tour_number")
      : Promise.resolve({ data: null }),
    getSignedUrls(STORAGE_BUCKETS.documents, docFilePaths),
    // Фото водителя — служебным ключом после гарда, по его папке под локациями компании:
    // после переезда файл лежит под старой локацией (employeePhotoSignedUrls).
    driver ? employeePhotoSignedUrls(session.organization, [driver]) : Promise.resolve(new Map<string, string>()),
    // Ответственный в отпуске или на больничном (05.10): машина «Свободна», но за ним.
    v.assigned_employee_id ? loadDriversAway(session, today) : Promise.resolve(new Map<string, DriverAway>()),
  ]);
  const driverAway = v.assigned_employee_id ? (away.get(v.assigned_employee_id) ?? null) : null;
  // Причина — только у отпуска; больничный не называем (ст. 9 DSGVO), см. driver-away.ts.
  const driverAwayLabel = driverAwayText(driverAway, today, locale);
  const docFileUrls = Object.fromEntries(docFilePaths.map((p) => [p, signedUrls.get(p)]).filter(([, u]) => u));
  const driverTourLabel: string | null = driverTours?.length
    ? (driverTours as { tour_number: string; zone: string | null }[])
        .map((tr) => `${tr.tour_number}${tr.zone ? ` (${tr.zone})` : ""}`)
        .join(", ")
    : null;
  const driverPhotoUrl = driver?.photo_path ? driverPhotoUrls.get(driver.photo_path) ?? null : null;

  // Аккуратная сводка ключевых фактов (без «100500 пунктов»).
  // Первая регистрация — самая ранняя Zulassung (перерегистрация не сдвигает).
  const firstRegistration =
    ((vehicleDocs as { doc_type: string; issued_on: string | null }[] | null) ?? [])
      .filter((d) => d.doc_type === "registration" && d.issued_on)
      .map((d) => d.issued_on as string)
      .sort()[0] ?? null;
  // «До ТО» показываем, только когда первое ТО внесено (решение владельца 22.09):
  // до этого число считалось бы от нулевого пробега последнего ТО и ничего не значило.
  // Строка километров и порог жёлтого — общие с плитками ПК (`key-tiles.ts`):
  // плитка не может разойтись с фактом, потому что считается тем же кодом.
  const untilServiceKm =
    h && Number.isFinite(h.km_until_service) && hasServiceBase(v.last_service_odometer) ? h.km_until_service : null;
  const serviceAccent = untilServiceKm != null ? serviceTone(untilServiceKm) : undefined;
  // `wideHidden` — факт, который на ПК уже стоит крупной плиткой (`vehicleKeyTiles`):
  // в шапке его прячем от lg, чтобы число не дублировалось (владелец 05.10). На телефоне
  // плиток нет — там факт остаётся. Условие то же, что у плитки: нет плитки — факт виден.
  const facts: { label: string; value: string; accent?: string; photoUrl?: string | null; wideHidden?: boolean }[] = [
    {
      label: t(locale, "driver"),
      value: [driverName || t(locale, "noDriver"), driverAwayLabel].filter(Boolean).join(" · "),
      photoUrl: driverPhotoUrl,
    },
    {
      label: t(locale, "status"),
      // Переданная — не «Defekt»: статус out_of_service у неё служебный.
      value: awayTo
        ? tFormat(locale, "lnkTransferredTo", { name: awayTo.companyName })
        : t(
            locale,
            STAGE_LABEL_KEY[
              resolveVehicleStage(
                v.status,
                h?.health_status ?? "green",
                Boolean(v.assigned_employee_id) && !driverAway,
              )
            ],
          ),
    },
    { label: t(locale, "odometer"), value: formatKm(v.current_odometer, locale), wideHidden: v.current_odometer > 0 },
    // Без первого ТО вместо числа — прямая подсказка, что делать, чтобы счётчик появился.
    ...(untilServiceKm != null
      ? [{
          label: t(locale, "untilService"),
          value: formatKm(untilServiceKm, locale),
          // Тон общий с плиткой (`serviceTone`): красный от 500 км, как строка статуса рядом.
          accent: serviceAccent === "danger" ? "text-danger" : serviceAccent === "warning" ? "text-warning" : undefined,
          wideHidden: true,
        }]
      : [{ label: t(locale, "untilService"), value: t(locale, "serviceNoBase") }]),
    ...(driverTourLabel ? [{ label: t(locale, "tour"), value: driverTourLabel }] : []),
    // Больше о машине в чтении (12.09): VIN, класс, топливо, бак, первая
    // регистрация из Zulassung, сервисный интервал.
    ...(v.vin ? [{ label: "VIN", value: v.vin }] : []),
    ...(v.vehicle_class ? [{ label: t(locale, "vehicleClass"), value: v.vehicle_class }] : []),
    ...(v.tank_liters ? [{ label: t(locale, "tankLiters"), value: `${v.tank_liters} l` }] : []),
    // Свой бак у электро и AdBlue-бак у дизеля (157) — рядом с топливным, тем же
    // правилом видимости, что и в форме редактирования.
    ...(v.fuel_type === "electric" && v.battery_kwh
      ? [{ label: t(locale, "batteryKwh"), value: `${v.battery_kwh} kWh` }]
      : []),
    ...(v.fuel_type === "diesel" && v.adblue_tank_liters
      ? [{ label: t(locale, "adblueTankLiters"), value: `${v.adblue_tank_liters} l` }]
      : []),
    ...(firstRegistration ? [{ label: t(locale, "firstRegistration"), value: firstRegistration }] : []),
    ...(v.service_interval_km
      ? [{ label: t(locale, "serviceInterval"), value: `${v.service_interval_km.toLocaleString(locale)} km` }]
      : []),
  ];

  // Данные для вкладки «Ремонты». «Всё» — браузер по годам (12 столбцов/год).
  const repairRows = repairsData?.rows ?? [];
  const repairYears = [...new Set(repairRows.map((r) => Number(r.occurred_on.slice(0, 4))))].sort(
    (a, b) => a - b,
  );
  const rMinYear = repairYears[0] ?? Number(today.slice(0, 4));
  const rMaxYear = repairYears[repairYears.length - 1] ?? Number(today.slice(0, 4));
  const reqYear = Number(sp.year);
  const repairYear =
    period === "all"
      ? Math.min(rMaxYear, Math.max(rMinYear, Number.isFinite(reqYear) ? reqYear : rMaxYear))
      : null;
  const repairRange =
    period === "all"
      ? repairYear != null
        ? { from: `${repairYear}-01-01`, to: `${repairYear}-12-31` }
        : null
      : periodRange(period, today);
  const repairsInPeriod = repairRows.filter(
    (r) => !repairRange || (r.occurred_on >= repairRange.from && r.occurred_on <= repairRange.to),
  );
  const repairsSum = repairsInPeriod.reduce((s, r) => s + r.total, 0);
  const repairsByMonth = new Map<string, number>();
  for (const r of repairsInPeriod) {
    const m = r.occurred_on.slice(0, 7);
    repairsByMonth.set(m, (repairsByMonth.get(m) ?? 0) + r.total);
  }
  const repairsMonthlyAsc = [...repairsByMonth.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  const repairsChart = repairsMonthlyAsc.map(([m, val]) => ({ label: m.slice(5, 7), value: val }));
  const repairsTableAsc = repairsMonthlyAsc.map(([m, val], i) => ({
    label: monthLabel(m, locale),
    value: val,
    delta: i > 0 ? val - repairsMonthlyAsc[i - 1][1] : null,
  }));
  const repairsTable = [...repairsTableAsc].reverse(); // новые сверху

  const tabCls = (active: boolean) =>
    `flex-1 rounded-full px-3 py-2 text-center text-sm font-medium transition ${
      active ? "bg-accent text-accent-foreground" : "bg-card text-muted-foreground"
    }`;

  // Действие из меню «⋯» — отдельным экраном: форма занимает страницу целиком,
  // а «Сохранить» возвращает в карточку авто, где запись уже на своём месте.
  const focusAddTask = canEditFleet && showAddTask;
  const focusAddDoc = canEditDocs && showAddDoc;
  const focusEdit = canEditFleet && showEdit;
  if (focusAddTask || focusAddDoc || focusEdit) {
    const back = `/fleet/${id}`;
    return (
      <FocusScreen
        title={t(locale, focusAddTask ? "addTask" : focusAddDoc ? "addDocument" : "editVehicle")}
      >
        {focusAddTask && (
          <VehicleTasksSection vehicleId={id} tasks={tasks} showList={false} showAdd returnTo={back} />
        )}
        {focusAddDoc && (
          <VehicleDocumentsSection
            orgId={session.organization!.id}
            vehicleId={id}
            documents={(vehicleDocs as VehicleDocument[]) ?? []}
            fileUrls={docFileUrls}
            today={today}
            locale={locale}
            showList={false}
            showAdd
            returnTo={back}
          />
        )}
        {focusEdit && (
          <section className="rounded-2xl bg-card p-4 shadow-sm">
            <VehicleForm
              vehicle={v}
              employees={(employees as EmployeeRef[]) ?? []}
              occupiedBy={occupiedBy}
            />
          </section>
        )}
      </FocusScreen>
    );
  }

  // Верх карточки на обеих вкладках: действия, листы статуса/переезда,
  // предупреждение огнетушителя, вкладки «Машина/Ремонты».
  const topBar = (
    <>
      {/* split-lead: «Назад» на ПК встаёт в эту строку; пустая (ни акта, ни «⋯»)
          с xl убрана, и «Назад» стоит своей строкой над карточкой (split-view.tsx). */}
      <div className="split-lead mb-3 flex items-center justify-end gap-2 xl:empty:hidden">
        {/* Повреждения вносят только отсюда (из списка автопарка кнопка убрана
            27.09): право — как у самого экрана, не «мастерская». */}
        {canSeeDamage && (
          <Link
            href={`/fleet/${id}/damage`}
            className="rounded-xl border border-border px-3 py-1.5 text-xs font-medium"
          >
            <AppIcon name="wrench" className="inline size-3.5 -translate-y-px" /> {t(locale, "damageInspection")}
          </Link>
        )}
        {(canEditFleet || canEditDocs || hasModuleAccess(session, "fleet") || hasModuleAccess(session, "inspection")) && (
          <VehicleActionsMenu
            vehicleId={id}
            canEditFleet={canEditFleet}
            canEditDocs={canEditDocs}
            canMove={canMove && !v.is_archived}
            canTransfer={canEditFleet && transferOptions.length > 0}
            // Обход и история открываются только со своими правами (L3): мастер
            // цеха без «Автопарка» получал пункт, который уводил его на главную.
            canSeeInspection={isAdmin(session) || hasModuleAccess(session, "inspection") || hasModuleAccess(session, "fleet")}
            canSeeHistory={isAdmin(session) || hasModuleAccess(session, "fleet")}
          />
        )}
      </div>
      {/* Смена статуса — из меню «⋯», адрес ?status=1; только с правом записи в автопарк. */}
      {canEditFleet && sp.status === "1" && (
        <VehicleStatusSheet vehicleId={id} current={v.status} basePath={`/fleet/${id}`} />
      )}
      {/* Передача в связанную фирму — из меню «⋯», адрес ?transfer=1. Архивная машина не передаётся. */}
      {canEditFleet && transferOptions.length > 0 && sp.transfer === "1" && (
        <TransferSheet
          kind="vehicle"
          id={id}
          name={vehicle.plate_number}
          fromName={session.company?.name ?? session.organization!.name}
          targets={transferOptions}
          basePath={`/fleet/${id}`}
          listPath="/fleet"
        />
      )}
      {/* Перемещение в другую локацию (132) — из меню «⋯», адрес ?move=1. */}
      {canMove && sp.move === "1" && (
        <MoveToLocation kind="vehicle" id={id} name={vehicle.plate_number} currentId={session.organization!.id} locations={session.depots} basePath={`/fleet/${id}`} />
      )}

      {/* Огнетушитель (211): за месяц — жёлтым, за неделю и после — красным. Ведёт
          на обход: новый срок с наклейки вносят там. */}
      {fxDue && !v.is_archived && fxTone(fxDue, today) !== "ok" && (() => {
        const left = fxDaysLeft(fxDue, today);
        const red = fxTone(fxDue, today) === "red";
        const text =
          left < 0
            ? tFormat(locale, "fxBannerExpired", { month: formatDueMonth(fxDue) })
            : tFormat(locale, "fxBannerSoon", { month: formatDueMonth(fxDue), days: String(left) });
        const cls = `mb-3 flex items-center gap-2 rounded-2xl border p-3 text-sm font-medium ${
          red ? "border-danger/45 bg-danger/12 text-danger" : "border-warning/45 bg-warning/12 text-warning"
        }`;
        const canOpenRound = isAdmin(session) || hasModuleAccess(session, "inspection") || hasModuleAccess(session, "fleet");
        return canOpenRound ? (
          <Link href={`/inspection/${id}`} className={cls}>
            <AppIcon name="warn" className="size-4 shrink-0" />
            <span className="min-w-0 flex-1">{text}</span>
            <AppIcon name="chevron" className="size-4 shrink-0 -rotate-90" />
          </Link>
        ) : (
          <p className={cls}>
            <AppIcon name="warn" className="size-4 shrink-0" />
            <span className="min-w-0 flex-1">{text}</span>
          </p>
        );
      })()}

      <div className="mb-4 flex gap-2">
        <Link replace href={`/fleet/${id}`} scroll={false} className={tabCls(tab === "vehicle")}>
          {t(locale, "vehicleTab")}
        </Link>
        {canSeeRepairs && (
          <Link replace href={`/fleet/${id}?tab=repairs`} scroll={false} className={tabCls(tab === "repairs")}>
            {t(locale, "maintenance")}
          </Link>
        )}
      </div>
    </>
  );

  if (tab === "repairs") {
    return (
      <div>
        {topBar}
        {!canSeeRepairs ? (
          // Адрес вкладки открыли напрямую без права «Мастерская»: объясняем, а не
          // показываем «ремонтов нет» (RLS отдала бы пустоту).
          <p className="rounded-2xl bg-card p-4 text-sm text-muted-foreground shadow-sm">
            {t(locale, "repairsNoRight")}
          </p>
        ) : (
          <div className="space-y-4">
            <div className="flex gap-2">
              <Link replace href={`/fleet/${id}?tab=repairs`} scroll={false} className={tabCls(rtab === "log")}>
                {t(locale, "fuelLog")}
              </Link>
              <Link replace href={`/fleet/${id}?tab=repairs&rtab=stats`} scroll={false} className={tabCls(rtab === "stats")}>
                {t(locale, "statistics")}
              </Link>
            </div>

            {rtab === "log" ? (
              <>
                {canEditMaint && (
                  <Link
                    href={`/maintenance/new?vehicle=${id}`}
                    className="block rounded-2xl bg-accent px-4 py-3 text-center text-sm font-medium text-accent-foreground"
                  >
                    {t(locale, "repairAdd")}
                  </Link>
                )}
                {repairRows.length === 0 ? (
                  <p className="py-6 text-center text-sm text-muted-foreground">{t(locale, "noRepairs")}</p>
                ) : (
                  <RepairsList repairs={repairRows} canEdit={canEditMaint} />
                )}
              </>
            ) : (
              <section className="space-y-4 rounded-2xl bg-card p-4 shadow-sm">
                <div className="no-scrollbar flex gap-1.5 overflow-x-auto">
                  {PERIODS.map((p) => {
                    const href =
                      p === DEFAULT_PERIOD
                        ? `/fleet/${id}?tab=repairs&rtab=stats`
                        : `/fleet/${id}?tab=repairs&rtab=stats&period=${p}`;
                    return (
                      <Link replace
                        key={p}
                        href={href}
                        scroll={false}
                        className={`shrink-0 rounded-full border px-3 py-1 text-xs font-medium ${
                          period === p
                            ? "border-accent bg-accent text-accent-foreground"
                            : "border-border bg-card text-muted-foreground"
                        }`}
                      >
                        {t(locale, PERIOD_LABEL[p])}
                      </Link>
                    );
                  })}
                </div>

                {period === "all" && repairYear != null && (
                  <div className="flex items-center justify-center gap-6">
                    <Link replace
                      href={`/fleet/${id}?tab=repairs&rtab=stats&period=all&year=${repairYear - 1}`}
                      scroll={false}
                      aria-label="‹"
                      className={`rounded-lg px-3 py-1 text-lg leading-none ${repairYear <= rMinYear ? "pointer-events-none opacity-25" : "text-muted-foreground hover:bg-muted"}`}
                    >
                      ‹
                    </Link>
                    <span className="min-w-12 text-center text-sm font-bold tabular-nums">{repairYear}</span>
                    <Link replace
                      href={`/fleet/${id}?tab=repairs&rtab=stats&period=all&year=${repairYear + 1}`}
                      scroll={false}
                      aria-label="›"
                      className={`rounded-lg px-3 py-1 text-lg leading-none ${repairYear >= rMaxYear ? "pointer-events-none opacity-25" : "text-muted-foreground hover:bg-muted"}`}
                    >
                      ›
                    </Link>
                  </div>
                )}

                <div className="flex items-baseline justify-between">
                  <p className="text-xs uppercase tracking-wide text-muted-foreground">
                    {t(locale, "repairsTotal")} · {repairsInPeriod.length} {t(locale, "repairsCount")}
                  </p>
                  <p className="text-lg font-bold tabular-nums">{repairsSum.toFixed(0)} €</p>
                </div>
                {repairsChart.length === 0 ? (
                  <p className="py-6 text-center text-sm text-muted-foreground">{t(locale, "noRepairs")}</p>
                ) : (
                  <>
                    <BarChart points={repairsChart} format={(n) => `${n.toFixed(0)}€`} />
                    <StatTable
                      rows={repairsTable}
                      valueLabel="€"
                      periodLabel={t(locale, "periodMonth")}
                      format={(n) => n.toFixed(0)}
                      moreLabel={t(locale, "showMore")}
                    />
                  </>
                )}
              </section>
            )}
          </div>
        )}
      </div>
    );
  }

  const planVehicle = { id, make: v.make, model: v.model, year: v.year, current_odometer: v.current_odometer };
  const planShown = servicePlanShown(planItems, planVehicle);
  // Плитки ключевых цифр на ПК (задача 6b) — ПК-вид тех же фактов: пробег и «до
  // ТО» из шапки (те же строки), ближайший срок — из блока документов ниже (тот
  // же список, тот же documentStatus и та же подпись состояния); правила отбора —
  // `vehicleKeyTiles`. Прав у плиток своих нет: шапку и документы видит каждый,
  // кто открыл карточку. Нет данных — нет плитки, ни одной — ряда нет.
  const keyTiles = vehicleKeyTiles({
    odometer: v.current_odometer,
    untilServiceKm,
    docs: (vehicleDocs as VehicleDocument[] | null) ?? [],
    today,
    locale,
  }).map((s) => ({
    label: t(locale, s.labelKey),
    value: s.value,
    sub: s.subKey ? t(locale, s.subKey) : undefined,
    tone: s.tone,
  }));
  // Оглавление карточки на ПК — только по блокам, которые отрисованы ниже
  // (без права — без блока и без пункта); подписи — заголовки самих блоков.
  const toc: CardTocItem[] = [
    { id: "veh-tasks", label: t(locale, "vehicleTasks") },
    ...(canSeeHandovers ? [{ id: "veh-handovers", label: t(locale, "handoverHistoryTitle") }] : []),
    ...(planShown ? [{ id: "veh-plan", label: t(locale, "servicePlan") }] : []),
    ...(canSeeIncidents ? [{ id: "veh-incidents", label: t(locale, "incidents") }] : []),
    ...(canSeeInsurance ? [{ id: "veh-insurance", label: t(locale, "insTitle") }] : []),
    { id: "veh-docs", label: t(locale, "documents") },
    ...(history ? [{ id: "veh-history", label: t(locale, "vehicleHistory") }] : []),
  ];
  // Две колонки на широкой панели (CardColumns): стопкой — прежний порядок.
  // Слева кнопки и поломка, задачи, передачи; справа регламент, штрафы/ДТП,
  // страховка — колонки вровень; документы и история — на всю ширину после
  // них (спек «Плотность»: у длинного блока не должно быть пустого соседа).
  return (
    <CardColumns
      head={
        <>
          {topBar}
          {/* Карточка авто — ключевая информация */}
          <section id="veh-main" className="mb-4 rounded-2xl bg-card p-4 shadow-sm">
            <div className="flex items-start justify-between gap-3">
              <div className="flex min-w-0 items-start gap-3">
                <span className="flex h-16 w-20 shrink-0 items-center justify-center">
                  <MakeLogo make={v.make} className="max-h-14 max-w-full" />
                </span>
                <div className="min-w-0">
                  <p className="truncate text-lg font-extrabold leading-tight tracking-tight">
                    {v.make?.toUpperCase() || v.fleet_number}
                  </p>
                  {/* Модель · год · исполнение — год виден и без модели. */}
                  {(v.model || v.year || v.trim) && (
                    <p className="truncate text-sm font-medium text-foreground/80">
                      {[v.model, v.year, v.trim].filter(Boolean).join(" · ")}
                    </p>
                  )}
                  <p className="mt-1 text-lg font-extrabold tracking-wide">{v.plate_number}</p>
                  <p className="text-[11px] text-muted-foreground">№ {v.fleet_number}</p>
                  {awayTo ? (
                    <p className="mt-1 inline-flex rounded-full bg-muted px-2 py-0.5 text-[11px] font-semibold text-muted-foreground">
                      <AppIcon name="swap" className="mr-1 inline size-3 translate-y-px" />
                      {tFormat(locale, "lnkTransferredTo", { name: awayTo.companyName })}
                      {` · ${formatDate(awayTo.on, null, locale)}`}
                    </p>
                  ) : v.is_archived && (
                    <p className="mt-1 inline-flex rounded-full bg-muted px-2 py-0.5 text-[11px] font-semibold text-muted-foreground">
                      <AppIcon name="archive" className="mr-1 inline size-3 translate-y-px" />
                      {t(locale, "archivedLabel")}
                      {v.archived_at ? ` · ${formatDate(v.archived_at, session.organization.timezone, locale)}` : ""}
                    </p>
                  )}
                </div>
              </div>
              <div className="flex shrink-0 flex-col items-end gap-1.5">
                <FuelBadge fuel={v.fuel_type ?? "diesel"} locale={locale} />
                {/* У переданной статус «out_of_service» — служебный, не поломка: «Defekt» врал бы. */}
                {!awayTo && (
                  <StageBadge
                    status={v.status}
                    health={h?.health_status ?? "green"}
                    hasDriver={Boolean(v.assigned_employee_id) && !driverAway}
                    hasServiceBase={hasServiceBase(v.last_service_odometer)}
                  />
                )}
              </div>
            </div>
            {driverAway && driverName && (
              <p className="mt-3 rounded-xl bg-sky-500/10 px-3 py-2 text-xs text-sky-700 dark:text-sky-300">
                {tFormat(locale, "fleetDriverAwayHint", { name: driverName })}
              </p>
            )}
            {/* Платформа больничных не видит (038) — статус выше может быть неполным (QA 05.10, R1). */}
            {session.isPlatformAdmin && v.assigned_employee_id && !driverAway && (
              <p className="mt-3 rounded-xl border border-dashed border-border px-3 py-2 text-xs text-muted-foreground">
                {t(locale, "fleetSickHiddenProvider")}
              </p>
            )}

            <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 border-t border-border pt-4">
              {facts.map((f) => (
                <div key={f.label} className={`min-w-0 ${f.wideHidden ? "lg:hidden" : ""}`}>
                  <dt className="text-[11px] uppercase tracking-wide text-muted-foreground">{f.label}</dt>
                  <dd className={`flex items-start gap-1.5 text-sm font-semibold ${f.accent ?? ""}`}>
                    {f.photoUrl && (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={f.photoUrl} alt={f.value} className="size-9 shrink-0 rounded-full object-cover" />
                    )}
                    <span className="min-w-0 break-words">{f.value}</span>
                  </dd>
                </div>
              ))}
            </dl>
          </section>

          {/* «Прошлая история» — машина бывала в связанной фирме: отрезки по фирмам и
              кнопка «Открыть в фирме …» там, где у человека есть членство. */}
          <PastHistory kind="vehicle" segments={pastHistory} className="mb-4" />

          {/* Плитки ключевых цифр — только на ПК (hidden до lg), между шапкой и
              оглавлением: сводка к шапке, а оглавление остаётся последним перед
              блоками, которые ведёт, и липнет к верху панели над ними. */}
          <VehicleKeyTiles tiles={keyTiles} />

          {/* Оглавление по блокам ниже — только на ПК (CardToc: hidden lg:flex). */}
          <CardToc items={toc} label={t(locale, "rptSections")} />
        </>
      }
      left={
        <>
          {canEditFleet && (
            <div className="mb-4 flex gap-2">
              <Link href={`/fleet/${id}/odometer`} className="flex-1">
                <Button variant="secondary" className="w-full">
                  {t(locale, "recordOdometer")}
                </Button>
              </Link>
              {!v.is_archived && (
                <div className="flex-1">
                  <ArchiveVehicleButton vehicleId={id} driverName={driverName} />
                </div>
              )}
            </div>
          )}

          {v.is_archived && !awayTo && (canEditFleetRight || (isAdmin(session) && canWrite(session))) && (
            <div className="mb-4 flex justify-end">
              <ArchivedVehicleActions
                vehicleId={id}
                plate={v.plate_number}
                canDelete={isAdmin(session) && canWrite(session)}
                canRestore={canEditFleetRight}
                afterDeleteHref="/fleet"
                returnsWithoutDriver={!v.assigned_employee_id}
              />
            </div>
          )}

          {canEditFleetRight && v.replacement_suggested_vehicle_id && replacement && v.assigned_employee_id && (
            <div className="mb-4 rounded-2xl border border-accent/40 bg-accent/10 p-4 text-sm text-foreground">
              <p className="font-semibold">{t(locale, "replacementSuggested")}</p>
              <p className="mt-0.5 text-xs text-muted-foreground">{t(locale, "replacementHint")}</p>
              <p className="mt-2 font-extrabold tracking-wide">
                {replacement.plate_number}
                <span className="ml-2 text-xs font-normal text-muted-foreground">
                  {[replacement.make, replacement.model].filter(Boolean).join(" ")} · № {replacement.fleet_number}
                </span>
              </p>
              <Link
                href={`/fleet/replace?employee=${v.assigned_employee_id}&vehicle=${v.replacement_suggested_vehicle_id}&reason=archive_replacement&archived=${id}`}
                className="mt-3 block rounded-full bg-accent px-4 py-2.5 text-center text-sm font-medium text-accent-foreground"
              >
                {t(locale, "confirmReplacement")}
              </Link>
            </div>
          )}

          {/* «Авто сломалось» создаёт ремонт — это право «Мастерская» (M2, 27.09). У
              автопарка без него кнопка ведёт на смену статуса: машину вывести из
              работы можно, а ремонт заведёт мастерская. */}
          {!v.is_archived && !canEditMaint && canEditFleet && (
            <div className="mb-4">
              <Link href={`/fleet/${id}?status=1`} className="block">
                <Button variant="danger" className="w-full">
                  <AppIcon name="warn" className="inline size-4 -translate-y-px" /> {t(locale, "breakdownReport")}
                </Button>
              </Link>
            </div>
          )}
          {/* Мастерская без автопарка (F-R1, 27.09): ремонт она заведёт, а вывести машину
              из работы не может — политика `vehicles update` только для автопарка, и
              UPDATE молча давал ноль строк. Объясняем, кто ставит статус, вместо формы. */}
          {!v.is_archived && canEditMaint && !canEditFleetRight && (
            <p className="mb-4 rounded-2xl border border-border bg-muted/40 p-3 text-xs text-muted-foreground">
              <AppIcon name="warn" className="mr-1 inline size-3.5 -translate-y-px" />
              {t(locale, "breakdownNeedsFleet")}
            </p>
          )}
          {!v.is_archived && canEditMaint && canEditFleetRight && (
            <div className="mb-4">
              {showBreakdown ? (
                <div>
                  <div className="mb-2 flex items-center justify-between">
                    <p className="text-sm font-semibold">{t(locale, "breakdownReport")}</p>
                    <Link href={`/fleet/${id}`} className="text-xs text-muted-foreground hover:underline">
                      ✕ {t(locale, "cancel")}
                    </Link>
                  </div>
                  <RepairForm
                    breakdown
                    servicePlanItems={planItems}
                    planVehicle={{ id, make: v.make, model: v.model, year: v.year }}
                    today={today}
                    defaultVehicleId={id}
                    vehicleLabel={[v.plate_number, v.make, v.model].filter(Boolean).join(" · ")}
                  />
                </div>
              ) : (
                <Link href={`/fleet/${id}?breakdown=1`} className="block">
                  <Button variant="danger" className="w-full">
                    <AppIcon name="warn" className="inline size-4 -translate-y-px" /> {t(locale, "breakdownReport")}
                  </Button>
                </Link>
              )}
            </div>
          )}

          <CardBlock id="veh-tasks">
            <div className="mb-4">
              <VehicleTasksSection
                vehicleId={id}
                // Открытые и недавно закрытые (M6): промах «Готово» можно вернуть.
                tasks={visibleVehicleTasks(tasks)}
                showAdd={false}
                canEdit={canEditFleet}
              />
            </div>
          </CardBlock>

          {canSeeHandovers && (
            <CardBlock id="veh-handovers">
              <div className="mb-4">
                <HandoverHistorySection rows={handovers} locale={locale} show="employee" canCorrect={isAdmin(session) && canWrite(session)} />
              </div>
            </CardBlock>
          )}
        </>
      }
      right={
        <>
          {/* Регламент (143): сроки расходников этой модели. Пусто — блока нет. */}
          {planShown && (
            <CardBlock id="veh-plan">
              <div className="mb-4">
                <VehicleServicePlan
                  items={planItems}
                  points={planPoints}
                  vehicle={planVehicle}
                  today={today}
                  locale={locale}
                />
              </div>
            </CardBlock>
          )}

          {/* Штрафы машины. Строка есть только у права «ДТП и штрафы» — у остальных
              на её месте пусто, а не «0 открытых»: ноль здесь прочли бы как факт
              «штрафов нет», хотя человек просто не видит строк (спек § 6). */}
          {canSeeIncidents && (
            <CardBlock id="veh-incidents">
              <div className="mb-4">
                <Link
                  href={`/incidents/fines?vehicle=${id}`}
                  className="flex min-h-11 items-center justify-between gap-3 rounded-2xl bg-card p-4 shadow-sm"
                >
                  <span className="text-sm font-medium tabular-nums">
                    <AppIcon name="warn" className="inline size-4 -translate-y-px" />{" "}
                    {tFormat(locale, "fineOpenCount", { n: openFines })}
                  </span>
                  <span className="text-sm text-muted-foreground">›</span>
                </Link>
              </div>
              {/* ДТП машины — по тому же правилу, что и штрафы: без права «ДТП и штрафы»
                  строки нет вовсе, а не «ДТП: 0» (спек § 6, находка A2). */}
              <div className="mb-4">
                <Link
                  href={`/incidents/accidents?vehicle=${id}`}
                  className="flex min-h-11 items-center justify-between gap-3 rounded-2xl bg-card p-4 shadow-sm"
                >
                  <span className="text-sm font-medium tabular-nums">
                    <AppIcon name="warn" className="inline size-4 -translate-y-px" />{" "}
                    {tFormat(locale, "accVehicleCount", { n: accidentsLabel })}
                  </span>
                  <span className="text-sm text-muted-foreground">›</span>
                </Link>
              </div>
            </CardBlock>
          )}

          {canSeeInsurance && (
            <CardBlock id="veh-insurance">
              <div className="mb-4">
                <VehicleCoverage
                  policy={coverage}
                  locale={locale}
                          addHref={canEditModule(session, "insurance") ? `/insurance?add=1&vehicle=${id}` : null}
                />
              </div>
            </CardBlock>
          )}
        </>
      }
      wide={
        <>
          <CardBlock id="veh-docs">
            <div className="mb-4">
              <VehicleDocumentsSection
                orgId={session.organization!.id}
                vehicleId={id}
                documents={(vehicleDocs as VehicleDocument[]) ?? []}
                fileUrls={docFileUrls}
                today={today}
                locale={locale}
                showAdd={false}
                canEdit={canEditDocs}
              />
            </div>
          </CardBlock>

          {history && (
            <CardBlock id="veh-history">
              <div className="mb-4">
                <VehicleHistorySection
                  events={history.events}
                  title={t(locale, "vehicleHistory")}
                  showAllLabel={tFormat(locale, "historyShowAll", { count: history.events.length })}
                  emptyLabel={t(locale, "historyNone")}
                  showReportLinks={hasModuleAccess(session, "fleet")}
                  reportLinkAriaLabel={t(locale, "historyReportLinkAria")}
                />
              </div>
            </CardBlock>
          )}
        </>
      }
    />
  );
}
