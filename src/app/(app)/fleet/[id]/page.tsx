import Link from "next/link";
import { homePath } from "@/lib/auth/home";
import { AppIcon } from "@/components/ui/app-icon";
import { CardBlock, CardColumns } from "@/components/layout/card-columns";
import { CardToc, type CardTocItem } from "@/components/layout/card-toc";
import { redirect, notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { readAll } from "@/lib/supabase/paged";
import { getSessionContext, hasModuleAccess, hasOrgContext, canEditModule, canWrite, isAdmin } from "@/lib/auth/session";
import { VehicleForm } from "@/components/fleet/vehicle-form";
import { MakeLogo } from "@/components/fleet/make-logo";
import { FuelBadge } from "@/components/fleet/fuel-badge";
import { StageBadge } from "@/components/fleet/stage-badge";
import { Button } from "@/components/ui/button";
import { ArchiveVehicleButton } from "@/components/fleet/archive-vehicle-button";
import { getDriverOccupancy } from "@/lib/fleet/occupancy";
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
import { VehicleDfzSection } from "@/components/fleet/vehicle-dfz-section";
import { getVehicleDfz } from "@/lib/dfz/read-server";
import { VehicleKeyTiles } from "@/components/fleet/vehicle-key-tiles";
import { formatKm, serviceTone, vehicleKeyTiles } from "@/lib/fleet/key-tiles";
import { FocusScreen } from "@/components/ui/focus-screen";
import { VehicleCoverage } from "@/components/insurance/vehicle-coverage";
import { VehicleServicePlan, servicePlanShown } from "@/components/workshop/vehicle-service-plan";
import { todayIn, formatDate, formatNumber } from "@/lib/i18n/datetime";
import { loadDriversAway } from "@/lib/fleet/driver-away-server";
import type { DriverAway } from "@/lib/fleet/driver-away";
import { driverAwayText } from "@/lib/fleet/driver-away-text";
import { coverageForVehicle } from "@/lib/insurance/coverage";
import { VehicleHistorySection } from "@/components/fleet/vehicle-history-section";
import {
  getVehicleHistory,
  incidentDriverName,
  incidentHistoryEvents,
  type VehicleHistoryAccident,
  type VehicleHistoryFine,
} from "@/lib/fleet/history";
import { fineStatus } from "@/lib/incidents/fine-status";
import { FINE_KIND_KEY, FINE_STATUS_KEY } from "@/lib/incidents/fine-labels";
import { accidentStatus } from "@/lib/incidents/accident-status";
import { ACCIDENT_FAULT_KEY, ACCIDENT_STATUS_KEY } from "@/lib/incidents/accident-labels";
import { getVehicleOpenRepairs } from "@/lib/maintenance/query";
import { OpenRepairBlock } from "@/components/fleet/open-repair-block";
import { VehicleRepairSheet } from "@/components/fleet/vehicle-repair-sheet";
import { loadOdometerPrefills } from "@/lib/telematics/odometer-prefill-server";
import type { OdometerPrefill } from "@/lib/telematics/odometer-prefill";
import { repairMenuRights } from "@/lib/fleet/repair-menu-rights";
import { openRepairState } from "@/lib/fleet/open-repair-state";
import { workshopPageRights } from "@/lib/workshop/require-server";
import { getStockOverview } from "@/lib/workshop/query";
import type { StockPartOption } from "@/lib/workshop/repair-ui";
import { fileCompanyLabel } from "@/lib/export/file-name";
import { t, tFormat, resolveLocale } from "@/lib/i18n/messages";
import { hasServiceBase } from "@/lib/maintenance/calc";
import { signCompanyFiles } from "@/lib/storage/moved-files-server";
import { employeePhotoHrefs } from "@/lib/personnel/sick-notes-server";
import { PhotoImg } from "@/components/ui/photo-img";
import { STORAGE_BUCKETS } from "@/lib/storage/paths";
import type { InsurancePolicy, Vehicle, VehicleDocument, VehicleHealth } from "@/types/database";
import { resolveVehicleStage, STAGE_LABEL_KEY } from "@/lib/fleet/stage";
import { fineBucket } from "@/lib/incidents/fine-status";
import { getServicePlanItems, getVehicleServicePoints } from "@/lib/workshop/plan-query";
import { getVehicleRoundState } from "@/lib/inspection/extinguisher-query";
import { vehicleIssues, worstTone } from "@/lib/fleet/attention";
import { issueText } from "@/lib/fleet/attention-text";
import { huDueMap } from "@/lib/inspection/extinguisher-query";
import { recordInOtherDepot } from "@/lib/locations/record-elsewhere";
import { RecordElsewhere } from "@/components/locations/record-elsewhere";

/** Сотрудник в этой странице нужен только как ссылка: подпись, аватар. */
type EmployeeRef = { id: string; full_name: string; photo_path: string | null };

export default async function VehicleDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ tank?: string; held?: string; repairClosed?: string; add?: string; edit?: string; tab?: string; breakdown?: string; repair?: string; recorded?: string; move?: string; status?: string; transfer?: string; dfz?: string }>;
}) {
  const { id } = await params;
  const sp = await searchParams;
  const showAddTask = sp.add === "task";
  const showAddDoc = sp.add === "doc";
  const showEdit = sp.edit === "1";
  const session = await getSessionContext();
  if (!hasOrgContext(session)) redirect("/login");
  // Ремонты переехали в Веркштат (спек 2026-10-11 § 3.3): вкладки ремонтов и формы поломки в карточке
  // больше нет. Старые закладки и ссылки ведут на саму карточку, без параметра.
  if (sp.tab === "repairs" || sp.breakdown !== undefined) {
    const keep = new URLSearchParams();
    for (const [k, val] of Object.entries(sp)) {
      if (k === "breakdown" || (k === "tab" && val === "repairs") || typeof val !== "string") continue;
      keep.set(k, val);
    }
    const qs = keep.toString();
    redirect(qs ? `/fleet/${id}?${qs}` : `/fleet/${id}`);
  }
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
  const companyId = session.company?.id ?? orgId;
  // Штрафы и ДТП машины — по всем локациям компании, которые человек видит: письмо
  // заводят в головной, а машина числится в депо (26.10, Sigma).
  const readableOrgIds = [...new Set([orgId, ...session.depots.map((d) => d.id)])];
  // Штрафы машины видит только право «ДТП и штрафы»: без него строки не читаются
  // (RLS), и счётчик показал бы ноль там, где штрафов три. Поэтому не строка с
  // нулём, а отсутствие строки (спек § 6, находка A2).
  const canSeeIncidents = isAdmin(session) || hasModuleAccess(session, "incidents");
  // Чем застрахована машина: свой полис, а если его нет — флотский.
  // Заводят полисы в разделе «Страховки», здесь только показываем.
  // Без права на страховки полисы не прочитать (RLS), и блок покрытия сказал бы
  // «полиса нет» там, где он есть, — просто не показываем его такому человеку.
  const canSeeInsurance = isAdmin(session) || hasModuleAccess(session, "insurance");
  // Digitaler Fahrzeugschein (283): карточку открывает и «Мастерская» без автопарка, а
  // журнал DFZ читается только с правом `fleet` — без него блока нет вовсе (иначе RLS
  // отдаст ноль строк и блок соврёт «нет»; спек §6.1).
  const canSeeDfz = isAdmin(session) || hasModuleAccess(session, "fleet");
  const locale = resolveLocale(session.profile?.locale);
  // Право на мастерскую — по фирме, не по активному членству (спек: «одно правило прав»). Считается
  // в той же волне, что и остальное; сбой хелпера права не роняет карточку — ремонтные пункты
  // просто не показываются, причина в логе.
  // Сбой — не «права нет»: помечаем `failed`, карточка прячет пункты ремонта и говорит об этом строкой.
  const workshopRights = workshopPageRights(session)
    .then((r) => ({ ...r, failed: false }))
    .catch((e) => {
      console.error("[fleet card] workshop rights:", e instanceof Error ? e.message : e);
      return { companyId: session.company?.id ?? session.organization.id, view: false, edit: false, failed: true };
    });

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
    { data: accidentRows, error: accidentsError },
    { data: policyRows },
    history,
    rights,
    openRepairs,
    repairStock,
    roundState,
    transferOptions,
    pastHistory,
    dfzData,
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
    // Документы одной машины копятся годами (ТÜV, страховки, акты) — страницами.
    readAll((a, b) =>
      supabase
        .from("vehicle_documents")
        .select("*")
        .eq("vehicle_id", id)
        .eq("organization_id", orgId)
        .order("created_at")
        .order("id")
        .range(a, b),
    ),
    getServicePlanItems(companyId),
    getVehicleServicePoints(companyId, id),
    // Считаем открытые письма по самим строкам, а не `count`: «открыт» — это не
    // колонка, а вывод из дат (fineBucket). Потолок в 500 последних штрафов на
    // одну машину здесь щедрый: столько писем на один номер не приходит и за
    // десять лет, а без границы сторож растущих таблиц не пустит.
    canSeeIncidents
      ? supabase
          .from("fines")
          .select(
            // Водитель — вложением по ключу (26.10): без права на сотрудников оно пустое,
            // тогда имя из письма (driver_name).
            "id, voided_at, paid_on, appealed_on, forwarded_on, driver_id, driver_name, driver_unresolved, is_history, " +
              "occurred_at, kind, amount, case_number, driver:employees(full_name)",
          )
          .in("organization_id", readableOrgIds)
          .eq("vehicle_id", id)
          .order("occurred_at", { ascending: false })
          .range(0, 499)
      : Promise.resolve({ data: null, error: null }),
    // ДТП машины — строками для раскрытия и ленты истории (26.10); данных второй
    // стороны и места здесь нет — их место в карточке ДТП. Ошибочные остаются в
    // ленте помеченными, из счётчика выпадают. Потолок — как у штрафов.
    canSeeIncidents
      ? supabase
          .from("accidents")
          .select("id, occurred_at, fault, insurer_reported_on, settled_on, report_path, voided_at, driver:employees(full_name)")
          .in("organization_id", readableOrgIds)
          .eq("vehicle_id", id)
          .order("occurred_at", { ascending: false })
          .range(0, 499)
      : Promise.resolve({ data: null, error: null }),
    canSeeInsurance
      ? supabase
          .from("insurance_policies")
          .select("*")
          .eq("organization_id", orgId)
          .in("scope", ["fleet", "vehicle"])
      : Promise.resolve({ data: null }),
    getVehicleHistory(session.organization, id, locale, session.organization.timezone, workshopRights.then((r) => r.view)),
    workshopRights,
    // Открытые ремонты (блок «Открытый ремонт»): функция базы, её видят и «Автопарк», и «Мастерская».
    // Сбой чтения не роняет карточку, но и не равен «ремонтов нет»: null = не загрузилось (openRepairState).
    getVehicleOpenRepairs(id).catch((e) => {
      console.error("[fleet card] open repairs:", e instanceof Error ? e.message : e);
      return null;
    }),
    // Склад — только для шторки «Добавить ремонт» (?repair=1) и только тому, кто вправе отметить
    // «Работа уже сделана» (мастерская фирмы на правку): её режиму нужны запчасти со склада.
    sp.repair === "1" ? workshopRights.then((r) => (r.edit ? getStockOverview(r.companyId) : null)) : Promise.resolve(null),
    // Огнетушитель (211): срок — из обходов; мастер без права на них получит null.
    getVehicleRoundState(orgId, id).catch(() => ({ fxDue: null, missing: null })),
    // Куда можно передать (связанные фирмы): сбой чтения не должен ронять карточку —
    // пункта «Передать в фирму…» просто не будет.
    canEditFleetRight ? transferTargets("vehicle").catch(() => []) : Promise.resolve([]),
    // «Прошлая история» (связанные фирмы): отрезки из журнала передач. Сбой чтения —
    // пустой блок, а не упавшая карточка (loadPastHistory сам глотает ошибку).
    loadPastHistory("vehicle", id),
    // DFZ: состояние, журнал и люди блока. Сбой чтения не роняет карточку — блока нет, причина в логе.
    canSeeDfz
      ? loadDfzBlock(supabase, orgId, readableOrgIds, id).catch((e) => {
          console.error("[fleet card] dfz:", e instanceof Error ? e.message : e);
          return null;
        })
      : Promise.resolve(null),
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
  // Пункты ремонта в «⋯» и шторки форм: право на мастерскую — по фирме (rights), «Автопарк» — право
  // самой карточки. Архивной и переданной машине ремонт не заводят (repairMenuRights).
  // Права не прочитались — пунктов нет и об этом сказано строкой (не «у тебя нет права»).
  const { canAddRepair, canRecordWork } = repairMenuRights({
    archived: v.is_archived || rights.failed,
    workshopEdit: rights.edit,
    fleetEdit: canEditFleetRight,
  });
  // Открытый ремонт держит статус машины (триггер 248): панель статуса и форма это объясняют.
  const { statusHeld, hasOpenRepair, showBlockError } = openRepairState(openRepairs);
  // Машина самой карточки для форм ремонта: список выбора не нужен (`workshop_repair_vehicles`
  // диспетчеру без права на мастерскую отдаёт пусто), форма получает ровно эту машину.
  const repairFormVehicle = {
    vehicleId: id,
    plateNumber: v.plate_number,
    make: v.make,
    model: v.model,
    year: v.year ?? null,
    currentOdometer: v.current_odometer,
    // Открытые ремонты не прочитались — форма судит по статусу машины и всё равно предупреждает
    // («уже в ремонте или сломана»); без статуса это запасное предупреждение не срабатывало.
    status: v.status,
    // Показание трекера дописывается после второй волны (шторка открыта).
    prefill: undefined as OdometerPrefill | undefined,
  };
  const repairStockOptions: StockPartOption[] = (repairStock?.items ?? []).map((i) => ({
    id: i.id,
    name: i.name,
    partNumber: i.part_number,
    unit: i.unit,
    category: i.category,
    balance: i.balance,
    lastUnitPrice: i.lastUnitPrice,
    nextLot: i.nextLot,
    nextLotAfter: i.nextLotAfter,
    compatibleModels: i.compatible_models,
  }));

  // Не посчитали — говорим «—», а не «0 открытых»: ноль читается как факт
  // «штрафов нет», и человек на него сошлётся.
  // История (276) открытой не считается: перенесённое дело — не очередь. Её
  // число — отдельной строкой, чтобы прошлое машины было видно, а не спрятано.
  const fineList = (fineRows as VehicleHistoryFine[] | null) ?? [];
  const totalFines = finesError ? "—" : String(fineList.filter((f) => !f.voided_at).length);
  const openFines = finesError
    ? "—"
    : String(fineList.filter((f) => !f.is_history && fineBucket(f) !== "closed").length);
  // То же правило для ДТП: не посчитали — «—», а не «0».
  const accidentList = (accidentRows as VehicleHistoryAccident[] | null) ?? [];
  const accidentsLabel = accidentsError ? "—" : String(accidentList.filter((a) => !a.voided_at).length);
  // Штрафы и ДТП — в ту же ленту истории по дате нарушения (26.10, владелец).
  const historyEvents = history
    ? [...history.events, ...incidentHistoryEvents(fineList, accidentList, locale, session.organization.timezone)].sort(
        (a, b) => (b.sort ?? "").localeCompare(a.sort ?? ""),
      )
    : [];

  // Пояс фирмы, не UTC: с полуночи до двух ночи по Берлину UTC — это вчера.
  const today = todayIn(session.organization.timezone);
  // На что обратить внимание (10.12): одним списком для блока вверху карточки.
  const issues = vehicleIssues({
    missing: roundState.missing?.items,
    fxDue: roundState.fxDue,
    huDue: huDueMap((vehicleDocs as VehicleDocument[] | null) ?? []).get(id),
    today,
  });
  const coverage = coverageForVehicle(
    ((policyRows as InsurancePolicy[] | null) ?? []).map((p) => ({ ...p })),
    id,
    today,
  );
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
  const [{ data: replacement }, { data: driverTours }, signedUrls, driverPhotoUrls, away, repairPrefills] = await Promise.all([
    v.replacement_suggested_vehicle_id
      ? supabase
          .from("vehicles")
          .select("plate_number, make, model")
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
    // Документы машины лежат в `<локация>/<id машины>/…`; после переезда — под старой
    // локацией, где у человека права может не быть (moved-files-server.ts).
    signCompanyFiles(session, STORAGE_BUCKETS.documents, docFilePaths, (rest) => rest.length === 2 && rest[0] === id),
    // Фото водителя — постоянный адрес (25.10), сверка его папки под локациями компании:
    // после переезда файл лежит под старой локацией (employeePhotoHrefs).
    driver ? employeePhotoHrefs(session.organization, [driver]) : Promise.resolve(new Map<string, string>()),
    // Ответственный в отпуске или на больничном (05.10): машина «Свободна», но за ним.
    v.assigned_employee_id ? loadDriversAway(session, today) : Promise.resolve(new Map<string, DriverAway>()),
    // Показание трекера для пробега в форме ремонта — только когда шторка открыта.
    canAddRepair && sp.repair === "1"
      ? loadOdometerPrefills(session.organization, [{ id, currentOdometer: v.current_odometer }])
      : Promise.resolve({} as Record<string, OdometerPrefill>),
  ]);
  repairFormVehicle.prefill = repairPrefills[id];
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
  // Водитель — ссылка на карточку сотрудника (просьба владельца 27.10). Правило то же,
  // что у гарда /employees/[id]: админ, «Сотрудники» или «Автопарк». Без права — текст,
  // иначе ссылка вела бы в редирект на домашнюю страницу.
  const canOpenEmployee = isAdmin(session) || hasModuleAccess(session, "hr") || hasModuleAccess(session, "fleet");
  const facts: { label: string; value: string; accent?: string; photoUrl?: string | null; wideHidden?: boolean; href?: string }[] = [
    {
      label: t(locale, "driver"),
      value: [driverName || t(locale, "noDriver"), driverAwayLabel].filter(Boolean).join(" · "),
      photoUrl: driverPhotoUrl,
      // Ссылка — только на найденного сотрудника: id без карточки (архив, другая
      // локация) подписан «Нет водителя», и вести ему некуда.
      ...(driver && canOpenEmployee ? { href: `/employees/${driver.id}` } : {}),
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
                // Пока первое ТО не внесено, сервисного статуса нет (173) — как у метки
                // ниже и в списке: иначе строка писала «Просрочен сервис» машине, которую
                // список наверх не поднимает (проверка стыков 25.11).
                hasServiceBase(v.last_service_odometer),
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
            fileSubject={v.plate_number}
            fileCompany={fileCompanyLabel(session)}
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
              statusHeld={statusHeld}
              statusUnknown={showBlockError}
            />
          </section>
        )}
      </FocusScreen>
    );
  }

  // Верх карточки: действия, листы статуса/ремонта/переезда, предупреждение огнетушителя.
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
        {(canEditFleet || canEditDocs || canAddRepair || hasModuleAccess(session, "fleet") || hasModuleAccess(session, "inspection")) && (
          <VehicleActionsMenu
            vehicleId={id}
            canEditFleet={canEditFleet}
            canEditDocs={canEditDocs}
            canMove={canMove && !v.is_archived}
            canTransfer={canEditFleet && transferOptions.length > 0}
            canAddRepair={canAddRepair}
            // Обход и история открываются только со своими правами (L3): мастер
            // цеха без «Автопарка» получал пункт, который уводил его на главную.
            canSeeInspection={isAdmin(session) || hasModuleAccess(session, "inspection") || hasModuleAccess(session, "fleet")}
            canSeeHistory={isAdmin(session) || hasModuleAccess(session, "fleet")}
          />
        )}
      </div>
      {/* Смена статуса — из меню «⋯», адрес ?status=1; только с правом записи в автопарк. */}
      {canEditFleet && sp.status === "1" && (
        <VehicleStatusSheet vehicleId={id} current={v.status} basePath={`/fleet/${id}`} statusHeld={statusHeld} statusUnknown={showBlockError} />
      )}
      {/* Формы ремонта — шторкой в самой карточке (спек § 3.3): диспетчер без права на мастерскую
          остаётся там, куда у него есть доступ. Адрес без права форму не открывает. */}
      {canAddRepair && sp.repair === "1" && (
        <VehicleRepairSheet
          vehicle={repairFormVehicle}
          hasOpenRepair={hasOpenRepair}
          canRecordWork={canRecordWork}
          planItems={planItems}
          points={planPoints}
          stock={repairStockOptions}
          basePath={`/fleet/${id}`}
          orgToday={today}
          timezone={session.organization.timezone}
        />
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

      {/* На что обратить внимание (10.12): нехватка огнетушителя, сетки, папки водителя
          по последнему обходу, срок огнетушителя (211) и срок TÜV — ОДИН блок, по строке
          на беспокойство, цвет — по худшему. Вещи и огнетушитель ведут на обход, TÜV —
          к документам машины. */}
      {!v.is_archived && issues.length > 0 && (() => {
        const red = worstTone(issues) === "red";
        const canOpenRound = isAdmin(session) || hasModuleAccess(session, "inspection") || hasModuleAccess(session, "fleet");
        return (
          <div
            className={`mb-3 divide-y rounded-2xl border text-sm font-medium ${
              red ? "divide-danger/20 border-danger/45 bg-danger/12" : "divide-warning/20 border-warning/45 bg-warning/12"
            }`}
          >
            {issues.map((issue) => {
              const cls = `flex items-center gap-2 px-3 py-2.5 ${issue.tone === "red" ? "text-danger" : "text-warning"}`;
              const href = issue.kind === "hu" ? "#veh-docs" : canOpenRound ? `/inspection/${id}` : null;
              const body = (
                <>
                  <AppIcon name="warn" className="size-4 shrink-0" />
                  <span className="min-w-0 flex-1">{issueText(locale, issue)}</span>
                  {href && <AppIcon name="chevron" className="size-4 shrink-0 -rotate-90" />}
                </>
              );
              return href ? (
                <Link key={issue.kind} href={href} className={cls}>
                  {body}
                </Link>
              ) : (
                <p key={issue.kind} className={cls}>
                  {body}
                </p>
              );
            })}
          </div>
        );
      })()}

    </>
  );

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
    ...(planShown ? [{ id: "veh-plan", label: t(locale, "servicePlan") }] : []),
    ...(canSeeIncidents ? [{ id: "veh-incidents", label: t(locale, "incidents") }] : []),
    ...(canSeeInsurance ? [{ id: "veh-insurance", label: t(locale, "insTitle") }] : []),
    { id: "veh-docs", label: t(locale, "documents") },
    ...(dfzData ? [{ id: "veh-dfz", label: t(locale, "dfzTitle") }] : []),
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
                    {v.make?.toUpperCase() || v.plate_number}
                  </p>
                  {/* Модель · год · исполнение — год виден и без модели. */}
                  {(v.model || v.year || v.trim) && (
                    <p className="truncate text-sm font-medium text-foreground/80">
                      {[v.model, v.year, v.trim].filter(Boolean).join(" · ")}
                    </p>
                  )}
                  <p className="mt-1 text-lg font-extrabold tracking-wide">{v.plate_number}</p>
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
                  <dd className={`text-sm font-semibold ${f.accent ?? ""}`}>
                    {f.href ? (
                      // Вид тот же, что у строки без ссылки (владелец 27.10: «кнопку не меняй»),
                      // меняется только то, что по нажатию открывается карточка сотрудника.
                      <Link href={f.href} prefetch={false} className="flex items-start gap-1.5">
                        {f.photoUrl && <PhotoImg src={f.photoUrl} alt={f.value} className="size-9 shrink-0 rounded-full object-cover" />}
                        <span className="min-w-0 break-words">{f.value}</span>
                      </Link>
                    ) : (
                      <span className="flex items-start gap-1.5">
                        {f.photoUrl && <PhotoImg src={f.photoUrl} alt={f.value} className="size-9 shrink-0 rounded-full object-cover" />}
                        <span className="min-w-0 break-words">{f.value}</span>
                      </span>
                    )}
                  </dd>
                </div>
              ))}
            </dl>
          </section>

          {/* «Прошлая история» — машина бывала в связанной фирме: отрезки по фирмам и
              кнопка «Открыть в фирме …» там, где у человека есть членство. */}
          <PastHistory kind="vehicle" segments={pastHistory} className="mb-4" />

          {/* Открытый ремонт (спек § 3.3): суть, этап, кто и когда; «Удалить» — автору пустого нового.
              Нет ремонтов — нет и блока. */}
          {showBlockError ? (
            <p role="alert" className="mb-4 rounded-2xl border border-warning/45 bg-warning/10 p-3 text-sm">
              <AppIcon name="warn" className="mr-1 inline size-4 -translate-y-px" />
              {t(locale, "repairOpenLoadFailed")}
            </p>
          ) : (
            <OpenRepairBlock
              repairs={openRepairs ?? []}
              workshopView={rights.view}
              canDelete={canWrite(session)}
              timezone={session.organization.timezone}
            />
          )}
          {rights.failed && (
            <p role="status" className="mb-4 rounded-2xl border border-border bg-muted/40 p-3 text-xs text-muted-foreground">
              {t(locale, "repairRightsLoadFailed")}
            </p>
          )}
          {sp.held === "1" && (
            <p role="status" className="mb-4 rounded-2xl border border-border bg-muted/40 p-3 text-sm">
              {t(locale, "repairHandoverHeld")}
            </p>
          )}
          {/* Акт выдачи закрыл открытый ремонт (292): говорим, иначе ремонт молча пропал из мастерской. */}
          {sp.repairClosed && sp.held !== "1" && (
            <p role="status" className="mb-4 rounded-2xl border border-border bg-muted/40 p-3 text-sm">
              {t(locale, "repairClosedByHandoverNotice")}
            </p>
          )}
          {/* Машина сохранена, а объём бака до KEPgeo не дошёл (форма, ?tank=pending):
              говорим прямо — иначе в карточке «71 l», а на карте литров нет, и
              причину искать негде. Ночной обход дошлёт сам. */}
          {sp.tank === "pending" && (
            <p role="status" className="mb-4 rounded-2xl border border-border bg-muted/40 p-3 text-sm">
              {t(locale, "tankKepgeoPending")}
            </p>
          )}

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
                  {[replacement.make, replacement.model].filter(Boolean).join(" ")}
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
              {/* Строки раскрываются в сами дела (владелец 26.10), как у сотрудника:
                  свежие сверху, каждое — ссылкой на карточку, история помечена.
                  Список целиком — последней строкой, в разделе штрафов. */}
              <div className="mb-4 rounded-2xl bg-card shadow-sm">
                <details className="group">
                  <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 p-4">
                    <span className="text-sm font-medium tabular-nums">
                      <AppIcon name="warn" className="inline size-4 -translate-y-px" />{" "}
                      {tFormat(locale, "fineTotalOpenCount", { n: totalFines, open: openFines })}
                    </span>
                    <span className="text-sm text-muted-foreground transition group-open:rotate-90">›</span>
                  </summary>
                  {fineList.length > 0 && (
                    <ul className="border-t border-border">
                      {fineList.map((f) => (
                        <li key={f.id} className="border-b border-border last:border-b-0">
                          <Link
                            prefetch={false}
                            href={`/incidents/fines/${f.id}`}
                            className={`block px-4 py-2.5 ${f.voided_at ? "opacity-60" : ""}`}
                          >
                            <p className="flex items-baseline justify-between gap-3 text-sm">
                              <span className="min-w-0 truncate font-medium">
                                {formatDate(f.occurred_at, session.organization!.timezone, locale)}
                                <span className="text-xs font-normal text-muted-foreground">
                                  {" · "}
                                  {t(locale, FINE_KIND_KEY[f.kind])}
                                </span>
                              </span>
                              {f.amount != null && (
                                <span className="shrink-0 whitespace-nowrap text-sm font-semibold tabular-nums">
                                  {formatNumber(f.amount, locale, 2)} €
                                </span>
                              )}
                            </p>
                            <p className="truncate text-xs text-muted-foreground">
                              {incidentDriverName(f) ? `${incidentDriverName(f)} · ` : ""}
                              {f.case_number ? `${f.case_number} · ` : ""}
                              {t(locale, FINE_STATUS_KEY[fineStatus(f)])}
                              {f.is_history ? ` · ${t(locale, "fineChipHistory")}` : ""}
                            </p>
                          </Link>
                        </li>
                      ))}
                    </ul>
                  )}
                  <Link
                    prefetch={false}
                    href={`/incidents/fines?vehicle=${id}`}
                    className="flex min-h-11 items-center justify-between gap-3 border-t border-border px-4 text-sm text-muted-foreground"
                  >
                    <span>{t(locale, "fineOpenInList")}</span>
                    <span>›</span>
                  </Link>
                </details>
              </div>
              {/* ДТП машины — по тому же правилу, что и штрафы: без права «ДТП и штрафы»
                  строки нет вовсе, а не «ДТП: 0» (спек § 6, находка A2). */}
              <div className="mb-4 rounded-2xl bg-card shadow-sm">
                <details className="group">
                  <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 p-4">
                    <span className="text-sm font-medium tabular-nums">
                      <AppIcon name="warn" className="inline size-4 -translate-y-px" />{" "}
                      {tFormat(locale, "accVehicleCount", { n: accidentsLabel })}
                    </span>
                    <span className="text-sm text-muted-foreground transition group-open:rotate-90">›</span>
                  </summary>
                  {accidentList.length > 0 && (
                    <ul className="border-t border-border">
                      {accidentList.map((a) => (
                        <li key={a.id} className="border-b border-border last:border-b-0">
                          <Link
                            prefetch={false}
                            href={`/incidents/accidents/${a.id}`}
                            className={`block px-4 py-2.5 ${a.voided_at ? "opacity-60" : ""}`}
                          >
                            <p className="truncate text-sm font-medium">
                              {formatDate(a.occurred_at, session.organization!.timezone, locale)}
                              <span className="text-xs font-normal text-muted-foreground">
                                {" · "}
                                {t(locale, ACCIDENT_FAULT_KEY[a.fault as keyof typeof ACCIDENT_FAULT_KEY])}
                              </span>
                            </p>
                            <p className="truncate text-xs text-muted-foreground">
                              {incidentDriverName(a) ? `${incidentDriverName(a)} · ` : ""}
                              {t(locale, ACCIDENT_STATUS_KEY[accidentStatus(a)])}
                            </p>
                          </Link>
                        </li>
                      ))}
                    </ul>
                  )}
                  <Link
                    prefetch={false}
                    href={`/incidents/accidents?vehicle=${id}`}
                    className="flex min-h-11 items-center justify-between gap-3 border-t border-border px-4 text-sm text-muted-foreground"
                  >
                    <span>{t(locale, "accOpenInList")}</span>
                    <span>›</span>
                  </Link>
                </details>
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
                fileSubject={v.plate_number}
                fileCompany={fileCompanyLabel(session)}
                documents={(vehicleDocs as VehicleDocument[]) ?? []}
                fileUrls={docFileUrls}
                today={today}
                locale={locale}
                showAdd={false}
                canEdit={canEditDocs}
              />
            </div>
          </CardBlock>

          {dfzData && (
            <CardBlock id="veh-dfz">
              <div className="mb-4">
                <VehicleDfzSection
                  orgId={orgId}
                  vehicleId={id}
                  plate={v.plate_number}
                  dfz={dfzData.dfz}
                  assignedEmployee={driver ? { id: driver.id, name: driver.full_name } : null}
                  drivers={dfzData.drivers}
                  employeesById={dfzData.employeesById}
                  today={today}
                  locale={locale}
                  canEdit={canEditFleet}
                  // Кнопки блока — по праву, и на архивной машине: «Оригинал удалён» нужен ей (§6.1).
                  canEditRight={canEditFleetRight}
                  isArchived={v.is_archived}
                  open={sp.dfz === "1"}
                />
              </div>
            </CardBlock>
          )}

          {history && (
            <CardBlock id="veh-history">
              <div className="mb-4">
                <VehicleHistorySection
                  events={historyEvents}
                  title={t(locale, "vehicleHistory")}
                  showAllLabel={tFormat(locale, "historyShowAll", { count: historyEvents.length })}
                  emptyLabel={t(locale, "historyNone")}
                  showReportLinks={hasModuleAccess(session, "fleet")}
                  reportLinkAriaLabel={t(locale, "historyReportLinkAria")}
                  // Акты передачи — строки этой ленты (23.10); карандаш исправления пробега — только админу.
                  canCorrect={isAdmin(session) && canWrite(session)}
                />
              </div>
            </CardBlock>
          )}
        </>
      }
    />
  );
}

type DfzPersonRow = { id: string; full_name: string; phone: string | null; nationality: string | null };

/**
 * Данные блока DFZ: журнал машины, водители для выдачи (не в архиве) и держатели копий из
 * журнала (могут быть в архиве или без флага водителя). Телефон и гражданство — только
 * здесь: номер для wa.me и язык сообщения (спек §6.1); в общий список карточки их не кладём.
 */
async function loadDfzBlock(
  supabase: Awaited<ReturnType<typeof createClient>>,
  orgId: string,
  /** Активная и локации компании: держатель копии мог остаться в прежней локации машины. */
  readableOrgIds: string[],
  vehicleId: string,
) {
  const [dfz, { data: driverRows, error: dErr }] = await Promise.all([
    getVehicleDfz(supabase, orgId, vehicleId),
    supabase
      .from("employees")
      .select("id, full_name, phone, nationality")
      .eq("organization_id", orgId)
      .eq("is_driver", true)
      .is("archived_at", null)
      .order("full_name"),
  ]);
  if (dErr) throw new Error(`drivers: ${dErr.message}`);
  const toPerson = (e: DfzPersonRow) => ({ name: e.full_name, phone: e.phone ?? "", nationality: e.nationality });
  const drivers = ((driverRows as DfzPersonRow[] | null) ?? []).map((e) => ({ id: e.id, ...toPerson(e) }));
  const known = new Set(drivers.map((d) => d.id));
  const missing = [...new Set(dfz.events.map((e) => e.employee_id).filter((x): x is string => !!x && !known.has(x)))];
  const employeesById: Record<string, { name: string; phone: string; nationality: string | null }> = {};
  for (const d of drivers) employeesById[d.id] = toPerson({ ...d, full_name: d.name });
  if (missing.length) {
    // Держатели не из списка водителей — архивные и сотрудники другой локации (после
    // переезда машины): ищем по всем читаемым локациям; кого RLS не отдала — блок скажет
    // «Сотрудник другой локации».
    const { data, error } = await supabase
      .from("employees")
      .select("id, full_name, phone, nationality")
      .in("organization_id", readableOrgIds)
      .in("id", missing);
    if (error) throw new Error(`holders: ${error.message}`);
    for (const e of (data as DfzPersonRow[] | null) ?? []) employeesById[e.id] = toPerson(e);
  }
  return { dfz, drivers, employeesById };
}
