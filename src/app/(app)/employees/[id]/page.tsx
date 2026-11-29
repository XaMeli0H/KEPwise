// src/app/(app)/employees/[id]/page.tsx
import { cardReadOrgIds } from "@/lib/cards/scope-server";
import { InitialsAvatar } from "@/components/ui/initials-avatar";
import Link from "next/link";
import { homePath } from "@/lib/auth/home";
import { redirect, notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { AppIcon } from "@/components/ui/app-icon";
import { CardBlock, CardColumns } from "@/components/layout/card-columns";
import { CardToc, type CardTocItem } from "@/components/layout/card-toc";
import { getSessionContext, hasModuleAccess, isAdmin, canEditModule, canWrite, canOpenEmployeeCard } from "@/lib/auth/session";
import { cancelScheduledDismissal, restoreEmployee } from "@/lib/actions/personnel";
import { dueForArchive, isLeaving } from "@/lib/personnel/leaving";
import {
  checkDismissalAccess,
  dismissalAccessHold,
  type DismissalAccessStatus,
} from "@/lib/personnel/dismissal-access-server";
import { saveEmployeeCard } from "@/lib/actions/employees";
import { LeaveForm } from "@/components/layout/leave-form";
import { EmployeePhotoForm } from "@/components/personnel/employee-photo-form";
import { OnboardingChecklist } from "@/components/personnel/onboarding-checklist";
import { ageYears, tenure } from "@/lib/personnel/internship";

// Подпись документа в выборе договора к периоду. Тот же словарь, что в разделе
// документов; держать его здесь дешевле, чем экспортировать из клиентского
// компонента в серверный.
import { getOnboardingGroupRoles, getOnboardingItems } from "@/lib/personnel/onboarding-query";
import { readAll } from "@/lib/supabase/paged";
import { getEmployeeBriefings, getLastClosedTexts, type EmployeeBriefingRow } from "@/lib/briefings/query";
import { EmployeeBriefingsSection } from "@/components/personnel/employee-briefings-section";
import {
  HiringBriefingForm,
  type HiringTopicOption,
  type HiringVariantOption,
} from "@/components/briefings/hiring-briefing-form";
import { listTemplates } from "@/lib/briefings/template-copy-server";
import {
  LIBRARY_TOPICS,
  templateLocaleFor,
  toBrowserRow,
  variantForJobRole,
  type TemplateRegistryRow,
} from "@/lib/briefings/template-library";
import { BRIEFING_PRESETS } from "@/lib/briefings/presets";
import { DocumentsSection } from "@/components/personnel/documents-section";
import { CopyValue } from "@/components/ui/copy-value";
import { FocusScreen } from "@/components/ui/focus-screen";
import { ScrollToHash } from "@/components/ui/scroll-to-hash";
import { EmployeeAccessSection } from "@/components/personnel/employee-access-section";
import { SickLeaveSection, type SickLeaveWithCertificates } from "@/components/personnel/sick-leave-section";
import { emailsByUserIds, type AccountEmail } from "@/lib/auth/user-emails";
import { employeeFileSignedUrls, employeePhotoHrefs, sickNoteSignedUrls } from "@/lib/personnel/sick-notes-server";
import { PhotoImg } from "@/components/ui/photo-img";
import { DSGVO_DELETED_REASON } from "@/lib/reports/people";
import { roundDays } from "@/lib/personnel/card-form";
import { MoveToLocation } from "@/components/locations/move-to-location";
import { getMoveHistory } from "@/lib/locations/move-history";
import { getHandoverHistory } from "@/lib/fleet/handover-history";
import { absenceHistory } from "@/lib/personnel/absence-history";
import {
  employeeHistory,
  type EmployeeHistoryAccident,
  type EmployeeHistoryCardHandover,
  type EmployeeHistoryFine,
} from "@/lib/personnel/employee-history";
import { maskCardNumber } from "@/lib/cards/logic";
import { EmployeeHistorySection } from "@/components/personnel/employee-history-section";
import { EmployeeWarenschadenSection } from "@/components/personnel/employee-warenschaden-section";
import { depotLabel } from "@/lib/auth/active-org";
import { getEmployeeWarenschadenSummary, type EmployeeWarenschadenGroup } from "@/lib/warenschaden/query";
import { EmployeeActionsMenu } from "@/components/personnel/employee-actions-menu";
import { EmployeeDataActions } from "@/components/personnel/employee-data-actions";
import { EmployeeDismissal } from "@/components/personnel/employee-dismissal";
import { returnActHref } from "@/lib/personnel/return-act";
import { vehiclesHeldBy } from "@/lib/personnel/held-vehicles-server";
import { EmployeeDfzBlock } from "@/components/personnel/employee-dfz-block";
import { getEmployeeDfzCopies, type EmployeeDfzCopy } from "@/lib/dfz/read-server";
import { EmployeeVehicleForm } from "@/components/personnel/employee-vehicle-form";
import { EmployeeTourForm } from "@/components/personnel/employee-tour-form";
import { SubmitButton } from "@/components/ui/submit-button";
import { comparePlates } from "@/lib/fleet/sort";
import { Checkbox, Input, Label, Select } from "@/components/ui/input";
import { PersonalIdsFields } from "@/components/personnel/personal-ids-fields";
import { AddressFields } from "@/components/personnel/address-fields";
import { EmploymentAnswersFields } from "@/components/personnel/employment-answers-fields";
import { SevereDisabilityField } from "@/components/personnel/severe-disability-field";
import { PersonalfragebogenBlock, type PfbFact } from "@/components/personnel/personalfragebogen-block";
import { personalfragebogenGaps, type PfbGap } from "@/lib/personnel/personalfragebogen-gaps";
import { companyLegalName, employerCompanyId } from "@/lib/personnel/company-legal-name-server";
import { EMPLOYEE_CARD_COLUMNS, type EmployeeCardRow } from "@/lib/personnel/employee-card-columns";
import { formatAddress, triStateValue } from "@/lib/personnel/personnel-fields";
import { countryName } from "@/lib/personnel/licence";
import { formatLicenceCategories } from "@/lib/personnel/licence";
import { TERMINATION_KEY } from "@/lib/personnel/termination";
import { formatDate, formatDays, formatNumber, todayIn } from "@/lib/i18n/datetime";
import { fineBucket, fineStatus, type FineStatusInput } from "@/lib/incidents/fine-status";
import { FINE_KIND_KEY, FINE_STATUS_KEY } from "@/lib/incidents/fine-labels";
import { ACCIDENT_FAULT_KEY, ACCIDENT_STATUS_KEY } from "@/lib/incidents/accident-labels";
import { accidentStatus } from "@/lib/incidents/accident-status";
import type { FineKind } from "@/types/database";
import { authorNames } from "@/lib/auth/authors";
import { onboardingMarkLabel, parseMark } from "@/lib/personnel/onboarding-marks";
import { formatIban, formatSvNumber, formatTaxId } from "@/lib/personnel/ids";
import {
  balanceEditable,
  factYearOf,
  leavingYear,
  needsBalanceEntry,
  vacationYearBalance,
  type VacationYearBalance,
} from "@/lib/scheduling/vacation-ledger";
import { loadVacationLedgers } from "@/lib/scheduling/vacation-ledger-server";
import { vacationFact } from "@/lib/scheduling/vacation-fact";
import { holidaysBetween, resolveFederalState } from "@/lib/scheduling/holidays";
import { JOB_ROLE_KEY, JOB_ROLE_ORDER } from "@/lib/personnel/job-roles";
import { MODULE_LABEL } from "@/lib/team/module-access";
import { fileCompanyLabel } from "@/lib/export/file-name";
import { t, tFormat, resolveLocale, type Locale } from "@/lib/i18n/messages";
import { employeesListRight } from "@/lib/personnel/roster-view";
import { recordInOtherDepot } from "@/lib/locations/record-elsewhere";
import { RecordElsewhere } from "@/components/locations/record-elsewhere";
import type {
  EmployeeDocument,
  DocumentType,
  EmploymentType,
  SickLeave,
  BriefingCategory,
} from "@/types/database";

const EMPLOYMENT_KEY: Record<EmploymentType, string> = {
  full_time: "fullTime",
  part_time: "partTime",
  mini_job: "miniJob",
  temporary: "temporaryType",
  lent_out: "lentOutType",
  borrowed: "borrowedType",
  managing_director: "managingDirectorType",
  unknown: "unknownType",
};

/**
 * Строка ДТП для ленты истории. Номер машины приезжает вложением по внешнему
 * ключу — так он есть и у архивной машины, которой нет в списке живых.
 */
type AccidentHistoryRow = Omit<EmployeeHistoryAccident, "vehicleLabel"> & {
  // PostgREST типизирует вложение как массив, хотя по внешнему ключу приезжает
  // объект — разбираем обе формы, как в сборщике досье.
  vehicle: { plate_number: string | null }[] | null;
};

/** Передача топливной карты для ленты истории; карта — вложением по ключу. */
type CardHandoverRef = { id: string; card_number: string; organization_id: string };
type CardHandoverHistoryRow = Pick<
  EmployeeHistoryCardHandover,
  "id" | "action" | "occurred_on" | "created_at" | "voided_at"
> & {
  // Та же двойная форма вложения, что у машины ДТП выше.
  card: CardHandoverRef | CardHandoverRef[] | null;
};

/** Номер машины из вложения; `null` — машины не видно (право автопарка своё). */
function accidentPlate(row: AccidentHistoryRow): string | null {
  const v = row.vehicle as unknown;
  const one = Array.isArray(v) ? v[0] : v;
  return ((one as { plate_number?: string | null } | null)?.plate_number ?? null) || null;
}

/** Пол (215): подписи анкеты. */
const GENDER_KEY: Record<"m" | "w" | "d", string> = { m: "genderM", w: "genderW", d: "genderD" };

export default async function EmployeeDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ leave?: string; edit?: string; add?: string; type?: string; move?: string; notReleased?: string; scanNotSaved?: string; accessNotClosed?: string; vacationYearChanged?: string }>;
}) {
  const { id } = await params;
  const sp = await searchParams;
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");

  if (!canOpenEmployeeCard(session)) redirect(homePath(session));
  const canEdit = canEditModule(session, "hr") || canEditModule(session, "fleet");
  // Инструктажи — своё право, не кадровое. Читать ведомости и писать в них
  // может только доступ к Compliance: ведомость с подписями — доказательный
  // документ, и раздавать запись в неё по кадровому праву нельзя.
  const canSeeBriefings = isAdmin(session) || hasModuleAccess(session, "compliance");
  const canEditBriefings = canEditModule(session, "compliance");
  // Перемещение между локациями (132): владелец/админ компании, локаций больше одной.
  // Под read-only подпиской переезд закрыт, как и любая запись (панель по ?move=1 тоже).
  const canMove = isAdmin(session) && canWrite(session) && session.depots.length > 1;
  // Штрафы человека видит только право «ДТП и штрафы» — даже кадровик с полным
  // `hr` без него строки не читает (RLS), и счётчик показал бы ноль у водителя с
  // тремя штрафами. Поэтому строки нет вовсе, а не строка с нулём (спек § 6).
  const canSeeIncidents = isAdmin(session) || hasModuleAccess(session, "incidents");
  // Журнал топливных карт RLS отдаёт только праву «Топливо» и админу. Без права
  // не спрашиваем вовсе: пустой ответ политики читался бы как «карт не выдавали».
  const canSeeCards = isAdmin(session) || hasModuleAccess(session, "fuel");
  // Копии Fahrzeugschein RLS отдаёт праву «Автопарк» и админу: без права не спрашиваем вовсе,
  // иначе пустой ответ читался бы как «копий нет».
  const canSeeDfz = isAdmin(session) || hasModuleAccess(session, "fleet");
  // Warenschaden (требования Auftraggeber) — право «Claims»: без него RLS вернёт ноль строк, и
  // раздел соврал бы «требований нет». Поэтому без права нет ни запроса, ни раздела.
  const canSeeWarenschaden = isAdmin(session) || hasModuleAccess(session, "claims");
  // § 2a — HR/compliance-артефакт: fleet-редактор без hr журнал не видит (RLS)
  // и фиксировать вручение не может — секцию ему не показываем вовсе.
  // sick_leaves: RLS пишет только hr|scheduling (fleet видит, кто на больничном,
  // но не оформляет) — уже отдельный canEdit тут не годится, см. personnel.ts.
  // Провайдеру больничные закрыты политикой БД — кнопку не показываем, иначе
  // она обещает действие, которое отобьётся отказом.
  const canSeeSickLeave = !session.isPlatformAdmin;
  // Сканы Krankenschein (186) — данные о здоровье: только hr|scheduling. Автопарк
  // видит, кто болен, но не есть ли скан: у него строки сканов RLS не отдаёт, и
  // «скан ожидается» у каждой записи было бы враньём.
  const canSeeSickNotes =
    canSeeSickLeave && (hasModuleAccess(session, "hr") || hasModuleAccess(session, "scheduling"));
  const canEditSickLeave =
    canSeeSickLeave && (canEditModule(session, "hr") || canEditModule(session, "scheduling"));
  // Schwerbehinderung (215) — данные ст. 9: только право «Сотрудники» (hr), и
  // никогда провайдеру (политика таблицы его отрезает; hasModuleAccess его
  // пропускает — поэтому явная проверка). Чтение — значение, запись — контрол.
  const canSeeHealth = !session.isPlatformAdmin && hasModuleAccess(session, "hr");
  const canEditHealth = canSeeHealth && canEditModule(session, "hr");
  // Блок Personalfragebogen (спек 01.10): список пробелов и PDF — кадрам (hr
  // view или edit) и админу фирмы; hasModuleAccess пускает обоих и провайдера
  // (тот скачивает без Schwerbehinderung). Ссылки на поля формы — при hr: edit.
  // Наблюдатель провайдера без сессии поддержки выгружать не может (граница
  // allowedReportOrgIds пуста, маршрут ответит 403) — кнопку и статус не
  // обещаем; факты блока он видит, как и всю карточку.
  const showPfbTools =
    hasModuleAccess(session, "hr") && !(session.isPlatformAdmin && session.observerMode && !session.supportMode);
  const canLinkPfbGaps = canEditModule(session, "hr");
  const showEdit = canEdit && sp.edit === "1";
  const showAddDoc = canEdit && sp.add === "doc";
  const addDocType: DocumentType = "contract";
  const showAddSick = canEditSickLeave && sp.add === "sick";
  const showAddBriefing = canEditBriefings && sp.add === "briefing";

  const supabase = await createClient();
  const orgId = session.organization.id;
  // Выдать, привязать или отвязать доступ — запись: read-only фирма кнопок не видит
  // (F-R2, 27.09; раньше кнопки были, а действие роняло карточку в экран ошибки).
  // Читать аккаунты может админ и в read-only; кнопки — только с записью.
  const canReadAccess = isAdmin(session);
  const canManageAccess = canReadAccess && canWrite(session);
  // Штрафы, ДТП и акты передач не переезжают вместе с человеком (штраф и ДТП
  // остаются в локации, где случились; акт едет с машиной). Лента карточки
  // читает их по всем локациям компании, где у смотрящего есть членство, —
  // пользовательским клиентом, то есть RLS каждой локации решает сама
  // (ночной аудит 27.09, S3-M5). Досье — служебным ключом по правам в локации
  // человека (решение «Личное дело…», qa/decisions.md).
  const readableOrgIds = [...new Set([orgId, ...session.depots.map((d) => d.id)])];

  // Три волны вместо десяти ступеней (12.09): сначала всё, что не зависит от
  // строки сотрудника, потом то, что зависит от неё, потом то, что зависит от
  // их результата. На облаке каждая ступень — отдельный поход в базу.
  const [
    { data: employee },
    { data: documents },
    { data: sickLeaves },
    { data: vacationLeaves },
    // Пункты приёма настраивает компания: чек-лист карточки строится по ним,
    // а не по нашему списку из восьми.
    onboardingItems,
    onboardingGroupRoles,
    briefingRows,
    briefingTexts,
    instructorNameRows,
    briefingTemplates,
    handovers,
    { data: orgVehicles },
    { data: orgTours },
    { data: fineRows },
    { data: accidentRows },
    { data: incidentFineRows, error: incidentFinesError },
    { count: driverAccidentCount, error: driverAccidentsError },
    dfzCopies,
    warenschaden,
    healthRes,
    { data: cardHandoverRows },
  ] =
    await Promise.all([
      // Явный список колонок (спек 01.10): тип строки выводится из него же.
      supabase.from("employees").select(EMPLOYEE_CARD_COLUMNS).eq("id", id).eq("organization_id", orgId).single(),
      // Документы, больничные и отпуска одного человека — страницами: за годы
      // работы (HGB 10 лет) их копится больше, чем кажется, а обрезанный по
      // тысяче список отпусков молча завысил бы остаток.
      readAll((a, b) =>
        supabase
          .from("employee_documents")
          .select("*")
          .eq("employee_id", id)
          .eq("organization_id", orgId)
          .order("created_at")
          .order("id")
          .range(a, b),
      ),
      readAll((a, b) =>
        supabase
          .from("sick_leaves")
          // Сканы — вложением (186): RLS отдаёт их только hr|scheduling, остальным [].
          .select("*, certificates:sick_leave_certificates(id, file_path, kind, created_at)")
          .eq("employee_id", id)
          .eq("organization_id", orgId)
          .order("starts_on", { ascending: false })
          .order("id")
          .range(a, b),
      ),
      readAll((a, b) =>
        supabase
          .from("leaves")
          // id и вид нужны ленте отсутствий, статус — расчёту остатка.
          .select("id, leave_type, status, starts_on, ends_on")
          .eq("employee_id", id)
          .eq("organization_id", orgId)
          .order("starts_on")
          .order("id")
          .range(a, b),
      ),
      getOnboardingItems(orgId),
      getOnboardingGroupRoles(orgId),
      // Инструктажи спрашиваем ТОЛЬКО при праве на модуль. Без права RLS
      // вернёт ноль строк без ошибки, и раздел нарисовал бы «не проведено» у
      // человека, которому всё провели вчера, — кадровик пошёл бы проводить
      // второй раз.
      canSeeBriefings
        ? getEmployeeBriefings(supabase, orgId, id, todayIn(session.organization.timezone))
        : Promise.resolve([] as EmployeeBriefingRow[]),
      canSeeBriefings
        ? getLastClosedTexts(supabase, orgId)
        : Promise.resolve(new Map<BriefingCategory, { title: string; content_summary: string }>()),
      // ФИО сотрудников — подсказки к полю «кто проводит» на экране приёма.
      // Через readAll, а не голый select: список растёт, а обрезанный молча по
      // первой тысяче выглядел бы как «такого человека нет».
      canEditBriefings
        ? readAll<{ full_name: string }>((a, b) =>
            supabase
              .from("employees")
              .select("full_name")
              .eq("organization_id", orgId)
              .eq("is_active", true)
              .order("full_name")
              .order("id")
              .range(a, b),
          )
        : Promise.resolve({ data: [] as { full_name: string }[], error: null }),
      // Реестр редакций из библиотеки — только на экране приёма: там материал
      // подставляется сам, а карточке без этого экрана он ни к чему.
      showAddBriefing
        ? listTemplates(supabase)
        : Promise.resolve([] as TemplateRegistryRow[]),
      // История передач: и то, что человек получал, и то, что сдавал.
      getHandoverHistory(readableOrgIds, { employeeId: id }, undefined, session.organization),
      supabase
        .from("vehicles")
        .select("id, plate_number, assigned_employee_id, employee:employees(full_name)")
        .eq("organization_id", orgId)
        .eq("is_archived", false)
        .order("plate_number"),
      // Туры: селект закрепления (несколько на сотрудника; на туре — один человек).
      supabase
        .from("tours")
        .select("id, tour_number, zone, assigned_employee_id, employee:employees(full_name)")
        .eq("organization_id", orgId)
        .eq("is_active", true)
        .order("tour_number"),
      // Штрафы — строками для общей ленты истории, за всё время (26.10, владелец):
      // перенесённая история (276) лежит в той же хронологии по дате нарушения, а
      // не только за последние 12 месяцев, как было с 20.09 по 26.10. Лента сама
      // сворачивает длинный список («показать все N»).
      // Ошибочные (`voided_at`) из запроса НЕ отсекаем: в ленте они остаются как
      // след («штраф был, оказался ошибкой»), но помечены — счётом водителя они
      // по-прежнему не являются, счёт живёт в разделе штрафов.
      canSeeIncidents
        ? readAll<EmployeeHistoryFine>((a, b) =>
            supabase
              .from("fines")
              .select("id, occurred_at, kind, amount, case_number, voided_at")
              .in("organization_id", readableOrgIds)
              .eq("driver_id", id)
              .order("occurred_at", { ascending: false })
              .order("id")
              .range(a, b),
          )
        : Promise.resolve({ data: [] as EmployeeHistoryFine[], error: null }),
      // ДТП за всё время и по тому же праву, что штрафы: до 20.09
      // лента показывала штрафы и молчала о ДТП, и карточка водителя, разбившего
      // машину, выглядела чище карточки того, кто переплатил за парковку.
      // Ошибочные (`voided_at`) остаются как след — они помечены статусом.
      canSeeIncidents
        ? readAll<AccidentHistoryRow>((a, b) =>
            supabase
              .from("accidents")
              // Машина — вложением, а не поиском по списку живых: разбитый
              // фургон нередко уезжает в архив, а строка ленты обязана назвать
              // номер и тогда.
              .select(
                "id, occurred_at, fault, insurer_reported_on, settled_on, report_path, voided_at, vehicle:vehicles(plate_number)",
              )
              .in("organization_id", readableOrgIds)
              .eq("driver_id", id)
              .order("occurred_at", { ascending: false })
              .order("id")
              .range(a, b),
          )
        : Promise.resolve({ data: [] as AccidentHistoryRow[], error: null }),
      // Блок «ДТП и штрафы» — как на карточке машины: открытые письма считаем по
      // строкам (статус — вывод из дат, не колонка), история (276) — отдельно.
      // Потолок 500 на человека щедрый, без границы сторож растущих таблиц не пустит.
      canSeeIncidents
        ? supabase
            .from("fines")
            // Раскрытие строки показывает сами штрафы (владелец 26.10): номер машины —
            // вложением, как у ДТП, иначе проданный фургон остался бы без номера;
            // без права на парк вложение пустое — берём номер из письма.
            .select(
              "id, voided_at, paid_on, appealed_on, forwarded_on, driver_id, driver_name, driver_unresolved, is_history, " +
                "occurred_at, kind, amount, case_number, plate_text, vehicle:vehicles(plate_number)",
            )
            .in("organization_id", readableOrgIds)
            .eq("driver_id", id)
            .order("occurred_at", { ascending: false })
            .range(0, 499)
        : Promise.resolve({ data: null, error: null }),
      canSeeIncidents
        ? supabase
            .from("accidents")
            .select("id", { count: "exact", head: true })
            .in("organization_id", readableOrgIds)
            .eq("driver_id", id)
            .is("voided_at", null)
        : Promise.resolve({ count: null, error: null }),
      // Сбой чтения не роняет карточку и не врёт «копий нет»: блок скажет «Не удалось загрузить».
      canSeeDfz
        ? getEmployeeDfzCopies(supabase, readableOrgIds, id).catch((err: unknown): EmployeeDfzCopy[] | null => {
            console.error("[employee card] dfz:", err instanceof Error ? err.message : err);
            return null;
          })
        : Promise.resolve([] as EmployeeDfzCopy[]),
      // Warenschaden — по тем же локациям компании, что штрафы и ДТП. Сбой чтения не
      // роняет карточку: раздел скажет «не удалось загрузить», а не «требований нет».
      canSeeWarenschaden
        ? getEmployeeWarenschadenSummary(readableOrgIds, id).catch((err: unknown): EmployeeWarenschadenGroup[] | null => {
            console.error("employee card: warenschaden", err instanceof Error ? err.message : err);
            return null;
          })
        : Promise.resolve(null),
      // Schwerbehinderung — пользовательским клиентом (RLS hr, без провайдера);
      // без права не спрашиваем вовсе.
      canSeeHealth
        ? supabase
            .from("employee_hr_health")
            .select("severe_disability")
            .eq("employee_id", id)
            .eq("organization_id", orgId)
            .maybeSingle()
        : Promise.resolve({ data: null, error: null }),
      // Передачи топливных карт этого человека — в ту же ленту истории. По всем
      // локациям компании, как акты машин: карта переезжает (198), а запись
      // остаётся там, где её сделали; RLS каждой локации решает сама.
      canSeeCards
        ? readAll<CardHandoverHistoryRow>((a, b) =>
            supabase
              .from("fuel_card_handovers")
              .select("id, action, occurred_on, created_at, voided_at, card:fuel_cards(id, card_number, organization_id)")
              .in("organization_id", readableOrgIds)
              .eq("employee_id", id)
              .order("occurred_on", { ascending: false })
              .order("created_at", { ascending: false })
              .order("id")
              .range(a, b),
          )
        : Promise.resolve({ data: [] as CardHandoverHistoryRow[], error: null }),
    ]);

  if (!employee) {
    // «Все локации» (/qa 08.10, U2): человек в другой СВОЕЙ локации (вкладка
    // осталась от прежней локации, переезд) — не голое «не найдено», а переход
    // туда. Только депо из session.depots; чужие фирмы («Связанные фирмы») — своим
    // отдельным блоком, не этим.
    const elsewhere = await recordInOtherDepot(supabase, "employees", id, session);
    if (elsewhere) {
      const lc = resolveLocale(session.profile?.locale);
      return (
        <RecordElsewhere
          locale={lc}
          depot={elsewhere}
          path={`/employees/${id}`}
          back={employeesListRight(session) ? { href: "/employees", label: t(lc, "backToEmployees") } : { href: homePath(session), label: t(lc, "backToHome") }}
        />
      );
    }
    notFound();
  }

  const e = employee as unknown as EmployeeCardRow;
  const severeDisability =
    (healthRes.data as { severe_disability: boolean | null } | null)?.severe_disability ?? null;
  // Сбой чтения — не «nicht angegeben»: строка покажет ошибку, контрола нет
  // (выбор поверх непрочитанного значения затёр бы его вслепую).
  const healthFailed = canSeeHealth && Boolean(healthRes.error);
  if (healthFailed) console.error("employee card: health", healthRes.error?.message);
  // Штрафы без права «ДТП и штрафы» не спрашивались вовсе — здесь пустой
  // массив, и в ленте этих строк просто нет. Это «не видно», а не «ноль».
  const fineList = (fineRows as EmployeeHistoryFine[] | null) ?? [];
  const accidentList = (accidentRows as AccidentHistoryRow[] | null) ?? [];
  // Не посчитали — «—», а не «0 открытых»: ноль прочтут как факт «штрафов нет».
  type IncidentFineRow = FineStatusInput & {
    id: string;
    is_history: boolean;
    occurred_at: string;
    kind: FineKind;
    amount: number | null;
    case_number: string;
    plate_text: string;
    vehicle: { plate_number: string } | { plate_number: string }[] | null;
  };
  const incidentFines = (incidentFineRows as IncidentFineRow[] | null) ?? [];
  const finePlate = (f: IncidentFineRow) => {
    const v = Array.isArray(f.vehicle) ? f.vehicle[0] : f.vehicle;
    return v?.plate_number || f.plate_text || "—";
  };
  // Одной строкой (владелец 26.10): сколько штрафов у человека всего (работа и
  // история, без ошибочных) и сколько из них открытых — работа, не закрытая.
  const totalFines = incidentFinesError ? "—" : String(incidentFines.filter((f) => !f.voided_at).length);
  const openFines = incidentFinesError
    ? "—"
    : String(incidentFines.filter((f) => !f.is_history && fineBucket(f) !== "closed").length);
  const accidentsLabel = driverAccidentsError ? "—" : String(driverAccidentCount ?? 0);


  type MemberRow = {
    id: string;
    user_id: string;
    is_active: boolean;
    module_access: Record<string, string> | null;
    is_owner: boolean;
  };
  // --- волна B: зависит от строки сотрудника ---
  const docFilePaths = ((documents as EmployeeDocument[] | null) ?? [])
    .map((d) => d.file_path)
    .filter((p): p is string => Boolean(p));
  // Сканы Krankenschein (186): строки прочитаны пользовательским клиентом (RLS
  // hr|scheduling), ссылки подписывает служебный ключ — после переезда человека
  // файл лежит под старым депо, и политика бакета новому кадровику ссылку не дала бы.
  const sickLeaveList = ((sickLeaves as SickLeaveWithCertificates[] | null) ?? []).map((l) => ({
    ...l,
    certificates: canSeeSickNotes ? (l.certificates ?? []) : [],
  }));
  const sickCertPaths = sickLeaveList.flatMap((l) => l.certificates.map((c) => c.file_path));
  const companyOrg = session.organization as { id: string; parent_id?: string | null };
  const [
    photoUrl,
    docFileUrls,
    membersRes,
    linkedRes,
    employeeProfileRes,
    markAuthors,
    sickCertUrls,
    vacationLedger,
    legalName,
  ] =
    await Promise.all([
    // Фото и файлы документов подписывает служебный ключ ПОСЛЕ гарда страницы
    // (строки прочитаны пользовательским клиентом): после переезда человека
    // файлы лежат под старым депо, и политика бакета новому кадровику ссылки
    // не дала бы (ночной аудит 27.09, S2-M2). Путь сверяется с папкой именно
    // этого сотрудника под локациями компании.
    e.photo_path
      ? employeePhotoHrefs(companyOrg, [{ id, photo_path: e.photo_path }]).then((m) => m.get(e.photo_path!) ?? null)
      : null,
    docFilePaths.length
      ? employeeFileSignedUrls(companyOrg, id, "employee-docs", docFilePaths)
      : Promise.resolve({} as Record<string, string>),
    // Доступ в приложение. Не-админу без привязки секция показывает только
    // «Без доступа» — данные не нужны.
    canReadAccess || e.user_id
      ? supabase
          .from("organization_members")
          .select("id, user_id, is_active, module_access, is_owner")
          .eq("organization_id", orgId)
      : Promise.resolve({ data: null }),
    // Занятые аккаунты нужны только админу (селект/подсказка привязки).
    canReadAccess
      ? supabase.from("employees").select("user_id").eq("organization_id", orgId).not("user_id", "is", null)
      : Promise.resolve({ data: null }),
    // Язык САМОГО сотрудника — им подставляется бланк на экране приёма:
    // подписывает он, а не кадровик. Привязанного аккаунта нет — немецкий
    // (спек § 3.3), и «Другой язык» рядом это поправит.
    showAddBriefing && e.user_id
      ? supabase.from("profiles").select("locale").eq("id", e.user_id).maybeSingle()
      : Promise.resolve({ data: null }),
    // Кто ставил галочки приёма — имена по auth id (профили коллег читаемы).
    authorNames(
      supabase,
      Object.values((e.onboarding as Record<string, unknown>) ?? {}).map((v) => parseMark(v)?.by),
    ),
    sickCertPaths.length
      ? sickNoteSignedUrls(companyOrg, id, sickCertPaths)
      : Promise.resolve({} as Record<string, string>),
    // Отпуск по годам с переносом (спек 01.10): отпуска с года заведения и
    // строки лет — свои выборки, в этой же волне. Сбой — блок отпуска не
    // рисуем вовсе: остаток без части отпусков опаснее пустого места.
    loadVacationLedgers(
      supabase,
      {
        id: orgId,
        timezone: session.organization.timezone,
        vacation_week: session.company?.vacation_week ?? session.organization.vacation_week,
        federal_state: resolveFederalState(session.organization, session.company),
      },
      [e],
    )
      .then((m) => m.get(id) ?? null)
      .catch((err) => {
        console.error("employee card: vacation ledger", err);
        return null;
      }),
    // Название фирмы для анкеты — из Marktzugang, иначе головной компании;
    // служебным ключом после гарда страницы (профиль открывает право
    // Marktzugang, а кадровику без него пробел знать нужно). Сбой — null:
    // пункт «Firmenname fehlt» тогда не показываем, а не врём им.
    showPfbTools
      ? companyLegalName(
          createAdminClient(),
          employerCompanyId({ company: session.company, organization: session.organization }),
        ).catch((err) => {
          console.error("employee card: legal name", err instanceof Error ? err.message : err);
          return null;
        })
      : Promise.resolve(null),
  ]);
  const memberRows = (membersRes.data as MemberRow[] | null) ?? [];
  const linkedEmps = (linkedRes.data as { user_id: string }[] | null) ?? [];
  const linkedUserIds = new Set(linkedEmps.map((r) => r.user_id));
  const unlinkedRows = canReadAccess
    ? memberRows.filter((m) => !m.is_owner && m.is_active && !linkedUserIds.has(m.user_id))
    : [];

  // --- волна C: зависит от результата волны B ---
  // Почты — ровно тех аккаунтов, что показываем (свой и непривязанные члены), по id:
  // первая страница listUsers({ perPage: 1000 }) с ростом платформы теряла людей (M8).
  const emailIds = [e.user_id, ...unlinkedRows.map((m) => m.user_id as string)].filter(
    (x): x is string => Boolean(x),
  );
  const [{ data: profileRows }, accountEmails] = await Promise.all([
    unlinkedRows.length > 0
      ? supabase.from("profiles").select("id, full_name").in("id", unlinkedRows.map((m) => m.user_id as string))
      : Promise.resolve({ data: null }),
    (async () => {
      if (!(canReadAccess || e.user_id) || emailIds.length === 0) return new Map<string, AccountEmail>();
      try {
        // Сервисный клиент — после гарда страницы; без ключа секция работает без почты.
        return await emailsByUserIds(createAdminClient(), emailIds);
      } catch {
        return new Map<string, AccountEmail>();
      }
    })(),
  ]);
  const emailByUserId = new Map<string, string>();
  for (const [uid, acc] of accountEmails) emailByUserId.set(uid, acc.email);
  const nameByUserId = new Map<string, string>();
  for (const pr of profileRows ?? []) nameByUserId.set(pr.id as string, (pr.full_name as string) ?? "");
  const locale = resolveLocale(session.profile?.locale);
  // В поясе фирмы: статусы документов и стажа считаются от «сегодня», а UTC
  // ночью даёт вчера.
  const today = todayIn(session.organization.timezone);
  const year = Number(today.slice(0, 4));
  // Увольнение оформлено, но дата не наступила: человек работает, машина, тур и
  // карта за ним, в архив он уйдёт ночью после своего последнего дня.
  const leaving = isLeaving(e, today);
  // Последний день позади, а ночной архив ещё не прошёл (T4, /qa 28.09): до этой
  // ночи карточка молчала — ни полосы, ни формы, ни отмены. Увольнение уже в
  // силе; в архив человек уйдёт ночью, а отменить его ещё можно.
  const dueTonight = dueForArchive(e, today);
  // Основание ухода — только тому, кто вправе увольнять: письмо человеку могут
  // вручить вечером, и до этого причина не должна идти по фирме (решение 20.09).
  const canSeeDismissal = canEditModule(session, "hr");
  // Отпуска и больничные одной лентой: вопрос у руководителя один — сколько
  // человека не было и почему.
  // Какие дни списываются — настройка компании (134), одна на все локации.
  const week = session.company?.vacation_week ?? session.organization.vacation_week;
  // Праздники земли локации (148): не списываются из отпуска; берём с запасом по годам для ленты.
  const federalState = resolveFederalState(session.organization, session.company);
  const holidays = holidaysBetween(year - 3, year + 1, federalState);
  const canSetState = isAdmin(session) || canEditModule(session, "depots");
  const holidaySet = new Set(holidays.keys());
  const absences = absenceHistory(
    (vacationLeaves as { id: string; leave_type: string; starts_on: string; ends_on: string }[] | null) ?? [],
    (sickLeaves as SickLeave[] | null) ?? [],
    week,
    holidaySet,
  );
  // Одна лента вместо трёх списков (решение владельца 20.09): отсутствия,
  // штрафы, передачи машин, подписанные инструктажи, документы и вехи
  // трудовых отношений. Подробности — в отчёте по сотруднику; карточка
  // показывает пять свежих и кнопку «Показать все».
  const history = employeeHistory(
    {
      absences,
      fines: fineList,
      accidents: accidentList.map((a) => ({
        ...a,
        vehicleLabel: accidentPlate(a),
      })),
      handovers,
      cardHandovers: ((cardHandoverRows as CardHandoverHistoryRow[] | null) ?? []).map(
        (h): EmployeeHistoryCardHandover => {
          const card = Array.isArray(h.card) ? (h.card[0] ?? null) : h.card;
          return {
            id: h.id,
            action: h.action,
            occurred_on: h.occurred_on,
            created_at: h.created_at,
            voided_at: h.voided_at,
            cardLabel: card ? maskCardNumber(card.card_number) : null,
            // Карточка карты открывается из локаций вида (05.11: в «Hauptstandort» — все депо с
            // «Топливом»); карта, уехавшая вне вида, по ссылке ответила бы «не найдено».
            cardUrl: card && (card.organization_id === orgId || cardReadOrgIds(session).includes(card.organization_id))
              ? `/cards/registry/${card.id}`
              : null,
          };
        },
      ),
      briefings: briefingRows,
      documents: (documents as EmployeeDocument[] | null) ?? [],
      employee: {
        internship_started_on: e.internship_started_on,
        employed_since: e.employed_since,
        employed_until: e.employed_until,
        termination_type: e.termination_type,
        archived_at: e.archived_at,
      },
    },
    locale,
    today,
  );
  // Переезд между локациями (23.09): лежит в audit_log с самого начала, но в
  // ленте его не было — на вопрос «когда его перевели и куда делся табельный»
  // ответить было нечем. Дописываем в ту же ленту и пересортировываем.
  for (const m of await getMoveHistory(session.organization.id, "employee", id, locale)) {
    history.push({
      sort: m.at,
      date: (m.at ?? "").slice(0, 10),
      icon: "truck",
      title: t(locale, "historyMovedLocation"),
      detail: [m.fromName ? `← ${m.fromName}` : "", m.detail].filter(Boolean).join(" · "),
    });
  }
  history.sort((a, b) => (a.sort < b.sort ? 1 : a.sort > b.sort ? -1 : 0));
  // Отпуск текущего года из гроссбуха: перенос, право года, взято, остаток.
  const vacation: VacationYearBalance | null = vacationLedger ? vacationYearBalance(vacationLedger, year) : null;
  // Договор с будущего года или практика без договора: права в этом году нет,
  // вписывать остаток нечего (спек 01.10) — «ab Vertrag», поля скрыты.
  const vacationEditable = vacationLedger ? balanceEditable(vacationLedger.baseYear, year) : false;
  // Ушёл в прошлом году или раньше: остатка текущего года нет (гроссбух его не
  // выдумывает), вписывать нечего — поля скрыты. Факт показывает год ухода.
  const leftBeforeYear = (() => {
    const ly = vacationLedger ? leavingYear(vacationLedger) : null;
    return ly != null && ly < year;
  })();
  // Год факта: текущий, у ушедшего — год ухода с пометкой «при уходе» (/qa 01.10).
  const factYear = vacationLedger ? factYearOf(vacationLedger, today) : { year, exit: null };
  // Ушёл (дата ухода позади, в т.ч. в этом году): карточка показывает «offen bei
  // Austritt», и поле «Urlaub übrig heute» спорило бы с ней — полей нет.
  const exited = factYear.exit != null;
  const vacationFieldsShown = vacationEditable && !leftBeforeYear && !exited;
  const factVacation: VacationYearBalance | null =
    factYear.year === year ? vacation : vacationLedger ? vacationYearBalance(vacationLedger, factYear.year) : null;
  // Пропорциональный отпуск дробный (8,33): в поле и на карточке — не больше
  // двух знаков, словами — в формате локали (S1-M2).
  const remaining = vacation ? roundDays(vacation.remaining) : null;
  // Перенос участвует только в обычном году: в году с якорем или legacy-поправкой
  // вписанная цифра уже его содержит, и поле дало бы двойной ввод.
  const carryApplies = vacation?.mode === "computed" && vacationFieldsShown;
  // Год с якорем: «Berechnung übernehmen» снимает вписанный остаток (/qa 01.10).
  const anchorApplies = vacation?.mode === "anchor" && vacationFieldsShown;
  const carryShown = vacation && carryApplies && !vacation.carryUnknown ? roundDays(vacation.carry) : null;
  const age = ageYears(e.birth_date, today);
  // Стёрт по ст. 17 DSGVO (обезличен, строка держится ради актов и ведомостей).
  const erased = e.archive_reason === DSGVO_DELETED_REASON;
  const canExportData = isAdmin(session) || canEdit;
  // Что увольнение сделает со входом — ЗАРАНЕЕ, на карточке (R2, /qa 28.09): отказ
  // «владелец / последний админ» раньше приходил после загрузки скана, а то, что
  // вход останется открытым (увольняет не-админ, SEC1a), не говорилось вовсе.
  // Только когда форма увольнения на экране и у человека есть аккаунт.
  let dismissalAccess: "owner" | "last_admin" | "held" | null = null;
  // Машина за человеком (решение владельца 17.10): уволить «сегодня» нельзя без
  // акта возврата, назначенное без него не уйдёт в архив. Карточка говорит это
  // заранее — у кнопки и на полосе увольнения. Служебным ключом: кадровик без
  // права на автопарк машин под RLS не видит, и подсказка молча пропала бы.
  // Одной волной с проверкой входа — независимые чтения.
  let heldPlates: string[] = [];
  const wantAccess = canEdit && !e.archived_at && !leaving && !dueTonight && !!e.user_id;
  if (canEdit && !e.archived_at) {
    try {
      const db = createAdminClient();
      const [held, access] = await Promise.all([
        vehiclesHeldBy(db, orgId, id),
        wantAccess
          ? (async () => {
              const status: DismissalAccessStatus = await checkDismissalAccess(db, id);
              if (status === "owner" || status === "last_admin") return status;
              if (status === "will_close" && (await dismissalAccessHold(db, session, id))) return "held" as const;
              return null;
            })()
          : Promise.resolve(null),
      ]);
      heldPlates = held.plates;
      dismissalAccess = access;
    } catch {
      // Без служебного ключа подсказки нет — действие проверит всё само.
    }
  }
  const canReturnVehicle = canEditModule(session, "fleet");
  const canEraseData = isAdmin(session) && canWrite(session);
  // Работающий без назначенного увольнения: «Выгрузить данные» и «Уволить» — одним рядом.
  const dismissPair = canEdit && !e.archived_at && !dueTonight && !leaving;
  const seniority = tenure(e.employed_since, today);
  const birthDateLabel = formatDate(e.birth_date, session.organization.timezone, locale);
  const employedSinceLabel = formatDate(e.employed_since, session.organization.timezone, locale);

  // У старых записей first_name/last_name пустые, но есть full_name — разбираем его,
  // чтобы форма редактирования была заполнена, а не пустая.
  const nameParts = e.full_name.trim().split(/\s+/);
  const firstNameValue = e.first_name || nameParts[0] || "";
  const lastNameValue = e.last_name || nameParts.slice(1).join(" ") || "";

  type Fact = { label: string; value: string; copy?: string; detail?: React.ReactNode };
  const address = formatAddress(e);
  // Отпуск года одним фактом (решение владельца 01.10): крупно — сколько
  // осталось, мелко — из чего число складывается.
  const vacationFacts = (): Fact[] => {
    const fmt = (k: string, n: number | string) =>
      k === "year"
        ? String(n)
        : k === "date"
          ? formatDate(String(n), session.organization!.timezone, locale)
          : k === "adj"
            ? `${Number(n) > 0 ? "+" : Number(n) < 0 ? "−" : ""}${formatDays(Math.abs(Number(n)), locale)}`
            : formatDays(Number(n), locale);
    const text = (p: { key: string; params: Record<string, number | string> }) =>
      tFormat(locale, p.key, Object.fromEntries(Object.entries(p.params).map(([k, v]) => [k, fmt(k, v)])));
    // Стажёр без договора или договор с будущего года: «0 / 24» читалось бы
    // как «всё отгулял».
    if (vacationLedger && !vacationEditable && !leftBeforeYear && e.vacation_days_per_year != null) {
      return [{ label: t(locale, "vacationEntitlement"), value: t(locale, "vacationNotYet") }];
    }
    if (!factVacation) {
      // Норма не задана — говорим об этом, а не молчим: «остатка нет» и
      // «не заполнили» выглядят одинаково только для того, кто заполнял.
      return vacationLedger && e.vacation_days_per_year == null && !e.archived_at
        ? [{ label: t(locale, "vacationEntitlement"), value: t(locale, "vacationNotSet") }]
        : [];
    }
    const fact = vacationFact(factVacation, {
      exit: factYear.exit,
      entryMissing: vacationLedger != null && !factYear.exit && needsBalanceEntry(vacationLedger, factYear.year),
    });
    return [{
      label: text(fact.label),
      value: text(fact.value),
      detail: fact.detail.map((part, i) => (
        <span key={i} className={part.warn ? "text-warning" : part.muted ? "text-muted-foreground" : undefined}>
          {part.op ? (part.op === "," ? ", " : ` ${part.op} `) : ""}
          {text(part)}
          {part.manual ? ` (${t(locale, "vacationCarryManual")})` : ""}
        </span>
      )),
    }];
  };

  const employeeFacts: Fact[] = [
    { label: t(locale, "employmentType"), value: t(locale, EMPLOYMENT_KEY[e.employment_type]) },
    {
      label: t(locale, "jobRole"),
      value:
        e.is_driver && e.is_flex
          ? `${t(locale, JOB_ROLE_KEY[e.job_role])} · FLEX`
          : t(locale, JOB_ROLE_KEY[e.job_role]),
    },
    ...(e.licence_categories?.length
      ? [{
          label: t(locale, "licenceCategories"),
          value: e.licence_country
            ? `${formatLicenceCategories(e.licence_categories)} · ${e.licence_country}`
            : formatLicenceCategories(e.licence_categories),
        }]
      : []),
    // Км вне тура (159). У водителя показываем и незаполненным: «нет километров» и
    // «ещё не спросили» выглядят одинаково только для того, кто заполнял, а по
    // этому полю считается ожидаемый пробег в аудите топлива.
    ...(e.is_driver || e.extra_km != null
      ? [
          {
            label: t(locale, "empExtraKm"),
            value:
              e.extra_km != null
                ? `${e.extra_km.toLocaleString(locale)} km`
                : t(locale, "empRouteNotSet"),
          },
        ]
      : []),
    ...(e.phone ? [{ label: t(locale, "phone"), value: e.phone, copy: e.phone }] : []),
    ...(e.email ? [{ label: t(locale, "email"), value: e.email, copy: e.email }] : []),
    // Ушедший: дата и основание (146) одним фактом — «14.09.2026 · Kündigung durch AG».
    // У работающего дата ухода живёт в форме, на карточке её нет.
    ...((e.archived_at || leaving || dueTonight) && (e.employed_until || e.termination_type)
      ? [{
          label: t(locale, "employedUntil"),
          value: [
            formatDate(e.employed_until, session.organization.timezone, locale),
            // Дату видят все, кому открыта карточка: без неё нельзя планировать.
            // Основание — только тот, кто вправе увольнять.
            canSeeDismissal && e.termination_type ? t(locale, TERMINATION_KEY[e.termination_type]) : "",
          ].filter(Boolean).join(" · "),
        }]
      : []),
    // Причина архива словами. Нужна прежде всего там, где человека убрала
    // ПРОГРАММА по наступившей дате: автора у такой записи нет, и без причины
    // карточка выглядела бы так же, как после ручного увольнения.
    // Дату ухода у ещё работающего показывает блок выше — здесь она не нужна.
    ...(e.archived_at && e.archive_reason
      ? [{ label: t(locale, "archiveReasonLabel"), value: e.archive_reason }]
      : []),
    // Возраст и стаж — в скобках, как просили («как в телеграме»): сокращения
    // по локали, без склонений. Стаж только от рабочего контракта.
    // Даты — через formatDate: сырой ISO («1978-04-03») немец в карточке не
    // читает, а на снимке лендинга это первое, за что цепляется глаз.
    ...(e.birth_date
      ? [{
          label: t(locale, "birthDate"),
          value: age != null
            ? `${birthDateLabel} (${tFormat(locale, "ageShort", { n: age })})`
            : birthDateLabel,
        }]
      : []),
    ...(e.internship_started_on
      ? [{
          label: t(locale, "internshipStartedOn"),
          value: formatDate(e.internship_started_on, session.organization.timezone, locale),
        }]
      : []),
    ...(e.employed_since
      ? [{
          label: t(locale, "employedSince"),
          value: seniority
            ? `${employedSinceLabel} (${tFormat(locale, "tenureShort", { y: seniority.years, m: seniority.months })})`
            : employedSinceLabel,
        }]
      : []),
    // Отпуск года (спек 01.10, «Карточка, блок фактов»): перенос, право года
    // (пересчитанное, не сырое поле), взято/запланировано, итог.
    ...vacationFacts(),
    ...(address ? [{ label: t(locale, "address"), value: address, copy: address }] : []),
  ];

  // Зарплатные данные — в свёрнутом блоке Personalfragebogen (решение владельца
  // 01.10): обзор карточки остаётся про работу. Только заполненное — пустые
  // графы перечислит список пробелов блока.
  const payrollFacts: PfbFact[] = [
    // В буфер — без пробелов: так ждут формы банков и Lohnbüro.
    ...(e.tax_id ? [{ label: t(locale, "taxId"), value: formatTaxId(e.tax_id), copy: e.tax_id }] : []),
    ...(e.social_security_number
      ? [{
          label: t(locale, "socialSecurityNumber"),
          value: formatSvNumber(e.social_security_number),
          copy: e.social_security_number,
        }]
      : []),
    ...(e.iban ? [{ label: t(locale, "ibanLabel"), value: formatIban(e.iban), copy: e.iban }] : []),
    ...(e.health_insurance
      ? [{ label: t(locale, "healthInsurance"), value: e.health_insurance, copy: e.health_insurance }]
      : []),
    ...(e.children_count != null
      ? [{ label: t(locale, "childrenCount"), value: String(e.children_count) }]
      : []),
    ...(e.birth_name ? [{ label: t(locale, "birthName"), value: e.birth_name }] : []),
    ...(e.birth_place ? [{ label: t(locale, "birthPlace"), value: e.birth_place }] : []),
    ...(e.gender ? [{ label: t(locale, "genderLabel"), value: t(locale, GENDER_KEY[e.gender]) }] : []),
    ...(e.nationality
      ? [{ label: t(locale, "nationality"), value: countryName(e.nationality, locale) }]
      : []),
    ...(e.weekly_hours != null
      ? [{ label: t(locale, "weeklyHoursShort"), value: tFormat(locale, "weeklyHoursValue", { n: e.weekly_hours.toLocaleString(locale) }) }]
      : []),
    ...(e.probation != null
      ? [{
          label: t(locale, "probation"),
          value:
            e.probation && e.probation_months
              ? `${t(locale, "yes")} · ${tFormat(locale, "probationMonthsValue", { n: e.probation_months })}`
              : t(locale, e.probation ? "yes" : "no"),
        }]
      : []),
    ...(e.other_employment != null
      ? [{
          label: t(locale, "otherEmployment"),
          value:
            e.other_employment && e.other_employment_marginal
              ? `${t(locale, "yes")} · ${t(locale, "otherEmploymentMarginal")}`
              : t(locale, e.other_employment ? "yes" : "no"),
        }]
      : []),
    ...(e.personengruppe
      ? [{ label: t(locale, "personengruppeLabel"), value: e.personengruppe === "000" ? t(locale, "personengruppeNone") : e.personengruppe }]
      : []),
  ];
  // Стёртому по ст. 17 — ни списка пробелов, ни PDF (маршрут откажет): звать
  // «дописать» данные обезличенного человека — неправда (/qa 01.10).
  const pfbGaps: PfbGap[] | "agency" | null = showPfbTools && !erased
    ? (() => {
        const g = personalfragebogenGaps(
          e,
          // Провайдеру и при сбое чтения графа не видна: пункта нет, а не «не указано».
          canSeeHealth && !healthFailed ? { severe_disability: severeDisability } : "hidden",
          { legal_name: legalName ?? "" },
        );
        // Имя фирмы не прочиталось — пробела по нему не знаем, не утверждаем.
        return g === "agency" || legalName !== null ? g : g.filter((x) => x.field !== "company_legal_name");
      })()
    : null;

  // Машину зовут по госномеру (23.10): порядок — по его цифрам, как в списке парка.
  (orgVehicles ?? []).sort((a, b) => comparePlates(a.plate_number, b.plate_number));
  const vehicleOptions = (orgVehicles ?? []).map((v) => ({
    id: v.id as string,
    label: v.plate_number,
    occupiedBy:
      v.assigned_employee_id && v.assigned_employee_id !== id
        ? ((v.employee as unknown as { full_name: string } | null)?.full_name ?? null)
        : null,
  }));
  const currentVehicleId =
    (orgVehicles ?? []).find((v) => v.assigned_employee_id === id)?.id ?? null;

  const tourOptions = (orgTours ?? []).map((tr) => ({
    id: tr.id as string,
    label: `${tr.tour_number}${tr.zone ? ` · ${tr.zone}` : ""}`,
    assignedTo:
      tr.assigned_employee_id && tr.assigned_employee_id !== id
        ? ((tr.employee as unknown as { full_name: string } | null)?.full_name ?? null)
        : null,
  }));
  const assignedTourIds = (orgTours ?? [])
    .filter((tr) => tr.assigned_employee_id === id)
    .map((tr) => tr.id as string);

  // Локализованное краткое описание прав: владелец — «owner», иначе модули с уровнем.
  // Ярлыки — из общего словаря пикера; admin в пикере нет, добавляем его ключ сверху.
  const ACCESS_MODULE_KEY: Record<string, string> = { ...MODULE_LABEL, admin: "adminArea" };
  const linkedMember = e.user_id
    ? memberRows.find((m) => m.user_id === e.user_id)
    : undefined;
  const linkedAccount = linkedMember
    ? {
        email: emailByUserId.get(linkedMember.user_id) ?? "",
        isActive: linkedMember.is_active,
        accessSummary: linkedMember.is_owner
          ? t(locale, "owner")
          : Object.entries(linkedMember.module_access ?? {})
              .map(
                ([k, v]) =>
                  `${t(locale, ACCESS_MODULE_KEY[k] ?? k)} (${t(locale, v === "edit" ? "accessEdit" : "accessView")})`,
              )
              .join(", "),
      }
    : null;
  // Привязка есть, а членства в ЭТОЙ локации нет — человек переехал, а аккаунт
  // остался в прежней (ночной аудит 27.09, S2-M3). Раньше секция показывала
  // «Создать аккаунт», и попытка падала «уже привязан» без пути назад. Теперь —
  // где аккаунт и кнопка «Отвязать» (unlinkEmployeeAccess правит только строку
  // сотрудника этой локации).
  let linkedElsewhere: { email: string; location: string | null } | null = null;
  if (e.user_id && !linkedMember && canReadAccess) {
    const { data: elsewhere } = await supabase
      .from("organization_members")
      .select("organization_id")
      .eq("user_id", e.user_id)
      .in("organization_id", readableOrgIds)
      .neq("organization_id", orgId)
      .limit(1);
    const otherOrg = (elsewhere as { organization_id: string }[] | null)?.[0]?.organization_id ?? null;
    linkedElsewhere = {
      email: emailByUserId.get(e.user_id) ?? "",
      location: otherOrg ? (session.depots.find((d) => d.id === otherOrg)?.name ?? null) : null,
    };
  }
  const unlinkedMembers = unlinkedRows.map((m) => ({
    memberId: m.id as string,
    email: emailByUserId.get(m.user_id) ?? "",
    fullName: nameByUserId.get(m.user_id) ?? "",
  }));

  // Действие из меню «⋯» — отдельным экраном, а не плашкой над карточкой:
  // форма занимает страницу целиком, «Сохранить» возвращает обратно в карточку,
  // где запись уже видна на своём месте.
  if (showAddDoc || showAddSick || showEdit || showAddBriefing) {
    const back = `/employees/${id}`;
    return (
      <FocusScreen
        title={t(
          locale,
          showAddDoc
            ? "addDocument"
            : showAddSick
              ? "addSickLeave"
              : showAddBriefing
                ? "empBriefingStart"
                : "editEmployee",
        )}
      >
        {showAddDoc && (
          <DocumentsSection
            employeeId={id}
            orgId={orgId}
            fileSubject={e.full_name}
            fileCompany={fileCompanyLabel(session)}
            documents={(documents as EmployeeDocument[]) ?? []}
            today={today}
            locale={locale}
            licenceCategories={e.licence_categories ?? []}
            licenceCountry={e.licence_country ?? null}
            defaultType={addDocType}
            showList={false}
            showAdd
            returnTo={back}
          />
        )}
        {showAddSick && (
          <SickLeaveSection
            orgId={orgId}
            employeeId={id}
            leaves={sickLeaveList}
            canSeeSickNotes={canSeeSickNotes}
            today={today}
            locale={locale}
            timezone={session.organization.timezone}
            showList={false}
            showAdd
            canEdit={canEditSickLeave}
            returnTo={back}
          />
        )}
        {showAddBriefing && (
          <HiringBriefingForm
            employeeId={id}
            // Только недостающие темы: подписанное заново не предлагаем, иначе
            // в доказательной папке появится вторая ведомость по тому же поводу.
            // Тема 8 (ежегодный инструктаж водителя) в приём не входит — её
            // проводят в течение первого года обычной ведомостью (28.09, п. 3).
            options={BRIEFING_PRESETS.filter(
              (p) => p.inHiring && !briefingRows.find((r) => r.category === p.category)?.lastDate,
            ).map<HiringTopicOption>((p) => {
              const own = briefingTexts.get(p.category);
              return {
                category: p.category,
                no: p.no,
                // Текст своей фирмы, если он есть: по нему уже подписывали все
                // остальные, и у новичка в Nachweis должно стоять то же самое.
                title: own?.title ?? t(locale, p.titleKey),
                content: own?.content_summary ?? t(locale, p.contentKey),
                law: p.law,
                recurrence: t(
                  locale,
                  p.recurrence === "annual" ? "briefingRecurrenceAnnual" : "briefingRecurrenceOnHire",
                ),
              };
            })}
            today={today}
            defaultInstructor={session.profile?.full_name ?? ""}
            instructorNames={instructorNameRows.data.map((r) => r.full_name)}
            // Путь в бакете в браузер не уезжает: экрану хватает даты редакции,
            // версии и id — файл открывает сервер после проверки права.
            templates={briefingTemplates.map(toBrowserRow)}
            // Язык бланка — сотрудника, а не кадровика: подписывает он.
            templateLocale={templateLocaleFor(
              resolveLocale((employeeProfileRes.data as { locale?: string } | null)?.locale),
            )}
            defaultVariant={variantForJobRole(e.job_role)}
            variantOptions={LIBRARY_TOPICS.filter(
              (x) => x.category === "gesamtunterweisung",
            ).map<HiringVariantOption>((x) => ({ variant: x.variant, title: t(locale, x.titleKey) }))}
            labels={{
              topics: t(locale, "briefingFormTopics"),
              date: t(locale, "briefingFormDate"),
              instructor: t(locale, "briefingFormInstructor"),
              nothingFound: t(locale, "nothingFound"),
              submit: t(locale, "empBriefingCreateAndSign"),
              topicsRequired: t(locale, "empBriefingTopicsRequired"),
              allDone: t(locale, "empBriefingAllDone"),
              stand: t(locale, "briefingLibStand"),
              otherLanguage: t(locale, "briefingLibOtherLanguage"),
              print: t(locale, "briefingLibPrint"),
              noTemplate: t(locale, "briefingLibNoTemplateHire"),
              noEdition: t(locale, "briefingLibNoEdition"),
              sampleNote: t(locale, "briefingLibSampleNote"),
              variantLabel: t(locale, "briefingLibVariant"),
            }}
          />
        )}
        {showEdit && (
      <section className="rounded-2xl bg-card p-4 shadow-sm">
        {/* Ссылки пробелов Personalfragebogen ведут сюда с #полем. */}
        <ScrollToHash />
        <div className="mb-4">
          <EmployeePhotoForm orgId={orgId} employeeId={id} currentUrl={photoUrl} fullName={e.full_name} />
        </div>
        <LeaveForm action={saveEmployeeCard.bind(null, id)} back={`/employees/${id}`} className="space-y-3">
          <div>
            <Label htmlFor="job_role">{t(locale, "jobRole")}</Label>
            <Select id="job_role" name="job_role" defaultValue={e.job_role}>
              {JOB_ROLE_ORDER.map((role) => (
                <option key={role} value={role}>
                  {t(locale, JOB_ROLE_KEY[role])}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <Label htmlFor="employment_type">{t(locale, "employmentType")}</Label>
            <Select id="employment_type" name="employment_type" defaultValue={e.employment_type}>
              <option value="full_time">{t(locale, "fullTime")}</option>
              <option value="part_time">{t(locale, "partTime")}</option>
              <option value="mini_job">{t(locale, "miniJob")}</option>
              <option value="temporary">{t(locale, "temporaryType")}</option>
              <option value="lent_out">{t(locale, "lentOutType")}</option>
              <option value="borrowed">{t(locale, "borrowedType")}</option>
              <option value="managing_director">{t(locale, "managingDirectorType")}</option>
              <option value="unknown">{t(locale, "unknownType")}</option>
            </Select>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <Label htmlFor="first_name">{t(locale, "firstName")}</Label>
              <Input id="first_name" name="first_name" defaultValue={firstNameValue} />
            </div>
            <div>
              <Label htmlFor="last_name">{t(locale, "lastName")}</Label>
              <Input id="last_name" name="last_name" defaultValue={lastNameValue} />
            </div>
          </div>
          {/* Табельный номер (Personal-Nr.) — вернули в карточку 19.10 по просьбе владельца:
              раньше его задавали только при создании, и опечатку было не исправить.
              Уникален в фирме (employees_org_code_uidx) — дубль отвечает «Код уже занят». */}
          <div>
            <Label htmlFor="employee_code">{t(locale, "employeeCode")}</Label>
            <Input id="employee_code" name="employee_code" defaultValue={e.employee_code ?? ""} autoComplete="off" />
          </div>
          {/* FLEX — не здесь, а первым вариантом в «Закреплённых турах» (04.10). */}
          {/* Км вне тура (159): «Sammelpunkt → Depot → Sammelpunkt» — одно число на
              день, без слова «дом» (15.10). Поле пустое, а не предзаполненное
              нулём — ноль здесь осмысленный ответ. */}
          <div>
            <Label htmlFor="extra_km">{t(locale, "empExtraKm")}</Label>
            <Input
              id="extra_km"
              name="extra_km"
              type="number"
              min={0}
              max={500}
              inputMode="numeric"
              defaultValue={e.extra_km ?? ""}
            />
            <p className="mt-1 text-[11px] text-muted-foreground">{t(locale, "empExtraKmHint")}</p>
          </div>
          <div>
            <Label htmlFor="phone">{t(locale, "phone")}</Label>
            <Input id="phone" name="phone" type="tel" inputMode="tel" defaultValue={e.phone} />
          </div>
          <div>
            <Label htmlFor="email">{t(locale, "email")}</Label>
            <Input id="email" name="email" type="email" inputMode="email" autoComplete="off" defaultValue={e.email} />
          </div>
          {/* Анкета (215): адрес тремя полями и личные графы Personalfragebogen. */}
          <fieldset className="space-y-3 rounded-xl border border-border p-3">
            <legend className="px-1 text-xs font-semibold text-muted-foreground">
              {t(locale, "cardSectionPersonal")}
            </legend>
            <AddressFields
              street={e.address_street}
              postalCode={e.address_postal_code}
              city={e.address_city}
            />
            <div className="grid grid-cols-2 gap-2">
              <div>
                <Label htmlFor="birth_name">{t(locale, "birthName")}</Label>
                <Input id="birth_name" name="birth_name" defaultValue={e.birth_name} placeholder={t(locale, "birthNameHint")} />
              </div>
              <div>
                <Label htmlFor="birth_place">{t(locale, "birthPlace")}</Label>
                <Input id="birth_place" name="birth_place" defaultValue={e.birth_place} />
              </div>
              <div>
                <Label htmlFor="gender">{t(locale, "genderLabel")}</Label>
                <Select id="gender" name="gender" defaultValue={e.gender ?? ""}>
                  <option value="">{t(locale, "notSpecified")}</option>
                  <option value="m">{t(locale, "genderM")}</option>
                  <option value="w">{t(locale, "genderW")}</option>
                  <option value="d">{t(locale, "genderD")}</option>
                </Select>
              </div>
              <div>
                <Label htmlFor="nationality">{t(locale, "nationality")}</Label>
                {/* Как страна выдачи прав: код ISO, белого списка нет. */}
                <Input
                  id="nationality"
                  name="nationality"
                  maxLength={2}
                  autoCapitalize="characters"
                  autoComplete="off"
                  spellCheck={false}
                  pattern="[A-Za-z]{2}"
                  placeholder="DE"
                  defaultValue={e.nationality ?? ""}
                />
                <p className="mt-1 text-[11px] text-muted-foreground">{t(locale, "nationalityHint")}</p>
              </div>
            </div>
          </fieldset>
          <PersonalIdsFields values={e} />
          <div className="grid grid-cols-2 gap-2">
            <div>
              <Label htmlFor="birth_date">{t(locale, "birthDate")}</Label>
              <Input id="birth_date" name="birth_date" type="date" defaultValue={e.birth_date ?? ""} />
            </div>
            <div>
              <Label htmlFor="internship_started_on">{t(locale, "internshipStartedOn")}</Label>
              <Input id="internship_started_on" name="internship_started_on" type="date" defaultValue={e.internship_started_on ?? ""} />
            </div>
            <div>
              <Label htmlFor="employed_since">{t(locale, "employedSince")}</Label>
              <Input id="employed_since" name="employed_since" type="date" defaultValue={e.employed_since ?? ""} />
              {/* Без этой строки поле читают как «с какого дня идёт отпуск», а
                  отпуск считается от контракта — это разные даты. */}
              <p className="mt-1 text-[11px] text-muted-foreground">{t(locale, "employedSinceHint")}</p>
            </div>
            {/* Даты увольнения здесь нет намеренно: увольнение — отдельный
                процесс со своим экраном, причиной и сканом. Два пути к одной
                колонке всегда расходятся, и правка «мимо» процесса оставляла бы
                человека уволенным без причины и документа. */}
          </div>
          {/* Занятость по анкете (215): часы, Probezeit, вторая работа. */}
          <fieldset className="space-y-3 rounded-xl border border-border p-3">
            <legend className="px-1 text-xs font-semibold text-muted-foreground">
              {t(locale, "cardSectionEmployment")}
            </legend>
            <div className="max-w-48">
              <Label htmlFor="weekly_hours">{t(locale, "weeklyHours")}</Label>
              <Input
                id="weekly_hours"
                name="weekly_hours"
                type="number"
                min={0}
                max={80}
                step="0.1"
                inputMode="decimal"
                defaultValue={e.weekly_hours ?? ""}
              />
            </div>
            <EmploymentAnswersFields
              probation={triStateValue(e.probation)}
              probationMonths={e.probation_months}
              otherEmployment={triStateValue(e.other_employment)}
              otherEmploymentMarginal={triStateValue(e.other_employment_marginal)}
            />
          </fieldset>
          <div className="grid grid-cols-2 gap-2">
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
            </div>
            {/* Договор с будущего года или практика без договора — вписывать
                нечего: поля остатка нет (спек 01.10). */}
            {/* Год, для которого показаны поля: сохранение после полуночи
                31.12 сверяет его с годом сервера и не пишет отпуск чужого года. */}
            <input type="hidden" name="vacation_year" value={year} />
            {vacationFieldsShown ? (
              <div>
                <Label htmlFor="vacation_balance">{t(locale, "vacationBalance")}</Label>
                <Input
                  id="vacation_balance"
                  name="vacation_balance"
                  type="number"
                  // Дробный остаток (8,33 при пропорции) без step="any" браузер
                  // считал неверным и молча не отправлял форму (S1-M2).
                  step="any"
                  inputMode="decimal"
                  defaultValue={remaining ?? ""}
                />
                {/* Что показали — пишем только изменённое, иначе любое
                    сохранение карточки «замораживало» бы расчёт (S1-H1). */}
                <input type="hidden" name="vacation_balance_shown" value={remaining ?? ""} />
                <p className="mt-1 text-[11px] text-muted-foreground">
                  {t(locale, "vacationBalanceHint")}
                </p>
                {/* Галочка, а не кнопка — та же причина, что у переноса: Enter
                    в любом поле нажимал бы кнопку по умолчанию. */}
                {anchorApplies && (
                  <Checkbox
                    id="vacation_anchor_reset"
                    name="vacation_anchor_reset"
                    value="1"
                    label={`${t(locale, "vacationCarryManual")} · ${t(locale, "vacationCarryReset")}`}
                  />
                )}
              </div>
            ) : (
              // Стажёр без договора или договор с будущего года: полей нет —
              // говорим почему, как в форме добавления (/qa 01.10).
              vacationLedger && (
                <p className="self-end text-[11px] text-muted-foreground">
                  {t(locale, exited || leftBeforeYear ? "vacationExitNoEdit" : "vacationBalanceNotNow")}
                </p>
              )
            )}
          </div>
          {/* Перенос с прошлого года — только в обычном году: при якоре или
              legacy-поправке он уже внутри вписанной цифры. */}
          {carryApplies && vacation && (
            <div>
              <Label htmlFor="vacation_carry">
                {tFormat(locale, "vacationCarryField", { year: year - 1 })}
              </Label>
              <Input
                id="vacation_carry"
                name="vacation_carry"
                type="number"
                min={0}
                step="any"
                inputMode="decimal"
                defaultValue={carryShown ?? ""}
                placeholder={vacation.carryUnknown ? t(locale, "vacationCarryUnknown") : undefined}
              />
              <input type="hidden" name="vacation_carry_shown" value={carryShown ?? ""} />
              {/* Галочка, а не кнопка: вторая кнопка отправки в форме стала бы
                  кнопкой по умолчанию, и Enter в любом поле сбрасывал бы перенос. */}
              {vacation.carryIsManual && (
                <Checkbox
                  id="vacation_carry_reset"
                  name="vacation_carry_reset"
                  value="1"
                  label={`${t(locale, "vacationCarryManual")} · ${t(locale, "vacationCarryReset")}`}
                />
              )}
              <p className="mt-1 text-[11px] text-muted-foreground">{t(locale, "vacationBothFieldsHint")}</p>
            </div>
          )}
          <div>
            <Checkbox
              id="vacation_prorated"
              name="vacation_prorated"
              defaultChecked={e.vacation_prorated}
              label={t(locale, "vacationProrated")}
            />
            <p className="mt-1 text-[11px] text-muted-foreground">
              {t(locale, "vacationProratedHint")}
            </p>
          </div>
          {/* Земля не задана (148): остаток посчитан без праздников. */}
          {!federalState && (
            <p className="text-[11px] text-muted-foreground">
              {t(locale, "holidaysNoState")}{" "}
              {canSetState ? (
                <Link href="/settings/depots" className="font-medium text-foreground underline underline-offset-2">
                  {t(locale, "holidaysNoStateSet")}
                </Link>
              ) : (
                t(locale, "holidaysNoStateAsk")
              )}
            </p>
          )}
          <div>
            <Label htmlFor="notes">{t(locale, "notes")}</Label>
            <textarea
              id="notes"
              name="notes"
              rows={3}
              defaultValue={e.notes}
              className="min-h-11 w-full rounded-full border border-border bg-card px-3 py-2 text-sm outline-none ring-blue-500 focus:ring-2"
            />
          </div>
          <SubmitButton variant="secondary" className="w-full">
            {t(locale, "save")}
          </SubmitButton>
        </LeaveForm>
      </section>
        )}
      </FocusScreen>
    );
  }

  // Подпись под галочкой: «Имя · дата, время». Время просили явно: по одной дате
  // не отличить, кто отметил пункт при приёме, а кто задним числом вечером.
  // Показываем строкой, а не подсказкой при наведении: на телефоне наведения нет.
  // Старые отметки без автора — только дата; отметки-галочки без времени (до 107)
  // не показывают ничего. Отметка из акта передачи (204) — «автоматически по акту
  // передачи от ДД.ММ.ГГГГ».
  const markLabels: Record<string, string> = {};
  for (const [key, value] of Object.entries((e.onboarding as Record<string, unknown>) ?? {})) {
    const mark = parseMark(value);
    if (!mark) continue;
    const label = onboardingMarkLabel(mark, {
      author: mark.by ? markAuthors.get(mark.by) : null,
      tz: session.organization.timezone,
      locale,
      t: (k) => t(locale, k),
    });
    if (label) markLabels[key] = label;
  }

  // Оглавление карточки на ПК — только по блокам, которые отрисованы ниже
  // (без права — без блока и без пункта); подписи — заголовки самих блоков.
  const showVehicleBlock = canEditModule(session, "fleet");
  const showToursBlock = canEditModule(session, "scheduling") || canEditModule(session, "hr");
  const showExitBlock = canEdit || canExportData;
  const toc: CardTocItem[] = [
    { id: "emp-pfb", label: t(locale, "pfbTitle") },
    ...(showVehicleBlock ? [{ id: "emp-vehicle", label: t(locale, "empAssignedVehicle") }] : []),
    ...(canSeeDfz ? [{ id: "emp-dfz", label: t(locale, "empDfzTitle") }] : []),
    ...(showToursBlock ? [{ id: "emp-tours", label: t(locale, "assignedTours") }] : []),
    { id: "emp-onboarding", label: t(locale, "onboarding") },
    { id: "emp-briefings", label: t(locale, "empBriefingsTitle") },
    { id: "emp-access", label: t(locale, "appAccessSection") },
    { id: "emp-history", label: t(locale, "empHistory") },
    ...(canSeeIncidents ? [{ id: "emp-incidents", label: t(locale, "incidents") }] : []),
    ...(canSeeWarenschaden ? [{ id: "emp-warenschaden", label: t(locale, "uhbEmpSection") }] : []),
    { id: "emp-docs", label: t(locale, "documents") },
    { id: "emp-absence", label: t(locale, "sickLeaves") },
    // Блок без заголовка — подпись по его действию: в архиве «Восстановить»
    // (стёртому по ст. 17 возврата нет — остаётся выгрузка), у работающего
    // «Увольнение» (ключ события отчёта), без права увольнять — «Выгрузить данные».
    ...(showExitBlock
      ? [{
          id: "emp-exit",
          label: t(
            locale,
            e.archived_at && !erased && canEdit ? "restoreEmployee" : canEdit && !e.archived_at ? "rptEvLeft" : "exportData",
          ),
        }]
      : []),
  ];

  // Две колонки на широкой панели (CardColumns): стопкой — прежний порядок
  // телефона: шапка, левая колонка, правая, широкий хвост. Слева анкета,
  // переезд, машина, туры, онбординг; справа инструктажи и доступ; на всю
  // ширину после колонок — история, документы, больничные, плашки архива,
  // увольнение/выгрузка. Правило плотности то же, что у машины (I-2, 04.10):
  // длинные списки в колонке оставляли рядом пустой хвост, а на всю ширину
  // его нет; стопкой порядок блоков не изменился ни на один.
  return (
    <CardColumns
      className="space-y-4"
      head={
        <>
          {/* Сохранили после полуночи 31.12: остальное записано, отпуск — нет. */}
          {sp.vacationYearChanged && (
            <p role="status" className="rounded-2xl bg-amber-50 p-3 text-sm text-amber-900 shadow-sm dark:bg-amber-950/40 dark:text-amber-200">
              {t(locale, "vacationYearChanged")}
            </p>
          )}


          {/* Карточка сотрудника — ключевая информация */}
          <section id="emp-main" className="rounded-2xl bg-card p-4 shadow-sm">
            <div className="flex items-start justify-between gap-3">
              <div className="flex min-w-0 items-center gap-3">
                {photoUrl ? (
                  <PhotoImg
                    src={photoUrl}
                    alt={e.full_name}
                    loading="eager"
                    className="size-24 shrink-0 rounded-full object-cover"
                    brokenView={<InitialsAvatar name={e.full_name} seed={e.id} size={96} />}
                  />
                ) : (
                  <InitialsAvatar name={e.full_name} seed={e.id} size={96} />
                )}
                <div className="min-w-0">
                  <h1 className="truncate text-xl font-extrabold leading-tight">{e.full_name}</h1>
                  {e.employee_code && (
                    <p className="text-xs text-muted-foreground">
                      {t(locale, "employeeCode")} {e.employee_code}
                    </p>
                  )}
                </div>
              </div>
              {/* «⋯» — в углу самой карточки (решение владельца 16.10): отдельной
                  строкой над карточкой кнопка висела в пустоте. «Назад» на ПК
                  теперь своей строкой над карточкой (split-view.tsx). */}
              {(e.archived_at || canEdit) && (
                <div className="-mr-2 -mt-2 flex shrink-0 items-center gap-1">
                  {e.archived_at && (
                    <span className="rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">
                      {t(locale, "archivedLabel")}
                    </span>
                  )}
                  {canEdit && (
                    <EmployeeActionsMenu
                      employeeId={id}
                      canAddSickLeave={canEditSickLeave}
                      canAddLeave={canEditModule(session, "scheduling") || canEditModule(session, "hr")}
                      canMove={canMove}
                    />
                  )}
                </div>
              )}
            </div>

            <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 border-t border-border pt-4">
              {employeeFacts.map((f) => (
                <div key={f.label} className="min-w-0">
                  <dt className="text-[11px] uppercase tracking-wide text-muted-foreground">{f.label}</dt>
                  <dd className="break-words text-sm font-semibold">
                    {f.copy ? <CopyValue value={f.value} copy={f.copy} /> : f.value}
                  </dd>
                  {f.detail && (
                    <dd className="mt-0.5 break-words text-[11px] text-muted-foreground">{f.detail}</dd>
                  )}
                </div>
              ))}
            </dl>

            {e.notes && <p className="mt-3 whitespace-pre-line text-sm text-muted-foreground">{e.notes}</p>}
          </section>

          {/* Оглавление по блокам ниже — только на ПК (CardToc: hidden lg:flex). */}
          <CardToc items={toc} label={t(locale, "rptSections")} />
        </>
      }
      left={
        <>
          {/* Personalfragebogen (решение владельца 01.10): свёрнутый блок с
              зарплатными данными, списком пробелов и PDF для Lohnbüro. */}
          <CardBlock id="emp-pfb">
            <PersonalfragebogenBlock
              employeeId={id}
              locale={locale}
              facts={payrollFacts}
              gaps={pfbGaps}
              canLink={canLinkPfbGaps}
              erased={erased}
              companyHref={hasModuleAccess(session, "marktzugang") ? "/marktzugang/profile" : null}
              health={
                // Schwerbehinderung (215): своим действием — общую форму карточки
                // правит и автопарк. Без права «Сотрудники» строки нет вовсе;
                // провайдеру — словами, почему пусто.
                canSeeHealth || session.isPlatformAdmin ? (
                  <div>
                    <p className="text-[11px] uppercase tracking-wide text-muted-foreground">{t(locale, "severeDisability")}</p>
                    {session.isPlatformAdmin ? (
                      <p className="text-sm text-muted-foreground">{t(locale, "severeDisabilityProviderLocked")}</p>
                    ) : healthFailed ? (
                      <p role="alert" className="text-sm text-danger">{t(locale, "errHealthReadFailed")}</p>
                    ) : canEditHealth && !erased ? (
                      <>
                        <SevereDisabilityField employeeId={id} value={severeDisability} />
                        <p className="mt-1 text-[11px] text-muted-foreground">{t(locale, "severeDisabilityHint")}</p>
                      </>
                    ) : (
                      <p className="text-sm font-semibold">
                        {t(locale, severeDisability === true ? "yes" : severeDisability === false ? "no" : "notSpecified")}
                      </p>
                    )}
                  </div>
                ) : null
              }
            />
          </CardBlock>

          {/* Перемещение в другую локацию (132) — из меню «⋯», адрес ?move=1. */}
          {canMove && sp.move === "1" && (
            <MoveToLocation kind="employee" id={id} name={e.full_name} currentId={session.organization!.id} locations={session.depots} basePath={`/employees/${id}`} />
          )}

          {showVehicleBlock && (
            <CardBlock id="emp-vehicle">
              <section className="rounded-2xl bg-card p-4 shadow-sm">
                <p className="mb-2 text-sm font-medium"><AppIcon name="truck" className="inline size-4 -translate-y-px" /> {t(locale, "empAssignedVehicle")}</p>
                <EmployeeVehicleForm
                  employeeId={id}
                  vehicles={vehicleOptions}
                  currentVehicleId={currentVehicleId}
                />
              </section>
            </CardBlock>
          )}

          {canSeeDfz ? (
            <CardBlock id="emp-dfz">
              <EmployeeDfzBlock
                copies={dfzCopies}
                orgId={session.organization.id}
                employeeId={id}
                locale={locale}
                timezone={session.organization.timezone}
                today={today}
                employedUntil={e.employed_until}
                archived={Boolean(e.archived_at)}
                canRevoke={canEditModule(session, "fleet")}
              />
            </CardBlock>
          ) : null}

          {showToursBlock && (
            <CardBlock id="emp-tours">
              <section className="rounded-2xl bg-card p-4 shadow-sm">
                <p className="mb-2 text-sm font-medium"><AppIcon name="globe" className="inline size-4 -translate-y-px" /> {t(locale, "assignedTours")}</p>
                <EmployeeTourForm employeeId={id} tours={tourOptions} assignedTourIds={assignedTourIds} isFlex={e.is_flex} />
              </section>
            </CardBlock>
          )}

          <CardBlock id="emp-onboarding">
            <OnboardingChecklist
              employeeId={id}
              jobRole={e.job_role}
              onboarding={e.onboarding}
              firstMarks={e.onboarding_first_marks}
              items={onboardingItems}
              groupRoles={onboardingGroupRoles}
              canEdit={canEdit}
              markLabels={markLabels}
            />
          </CardBlock>
        </>
      }
      right={
        <>
          {/* Инструктажи — рядом с приёмом: кадровик, оформляющий новичка, решает
              оба дела в одном месте. Без права на Compliance раздел говорит об
              этом словами: пустота на его месте читалась бы как «инструктажей
              нет», и человек пошёл бы проводить их заново. */}
          <CardBlock id="emp-briefings">
            {canSeeBriefings ? (
              <EmployeeBriefingsSection
                employeeId={id}
                rows={briefingRows}
                locale={locale}
                timezone={session.organization.timezone}
                canEdit={canEditBriefings}
                archived={Boolean(e.archived_at)}
              />
            ) : (
              <p className="rounded-2xl bg-card p-4 text-sm text-muted-foreground shadow-sm">
                {t(locale, "empBriefingsNoAccess")}
              </p>
            )}
          </CardBlock>

          <CardBlock id="emp-access">
            <EmployeeAccessSection
              employeeId={id}
              employeeName={e.full_name}
              employeeEmail={e.email}
              linked={linkedAccount}
              archived={Boolean(e.archived_at)}
              linkedElsewhere={linkedElsewhere}
              unlinkedMembers={unlinkedMembers}
              canManage={canManageAccess}
              selfDeletedAt={e.account_self_deleted_at ? formatDate(e.account_self_deleted_at, session.organization.timezone, locale) : null}
            />
          </CardBlock>
        </>
      }
      wide={
        <>
          {/* Одна лента вместо «Истории отсутствий», «Передач» и плитки штрафов.
              Штрафы в ней есть только у того, у кого право «ДТП и штрафы»: без
              права строк нет вовсе — это «не видно», а не «ноль» (спек § 6). */}
          <CardBlock id="emp-history">
            <div className="mb-4">
              <EmployeeHistorySection
                events={history}
                title={t(locale, "empHistory")}
                showAllLabel={tFormat(locale, "historyShowAll", { count: history.length })}
                emptyLabel={t(locale, "historyNone")}
              />
            </div>
          </CardBlock>

          {/* ДТП и штрафы человека — тот же блок, что у машины: открытые письма
              со ссылкой на список по водителю, число ДТП, история (276) рядом.
              Без права «ДТП и штрафы» блока нет вовсе, а не «0 открытых» (спек § 6). */}
          {canSeeIncidents && (
            <CardBlock id="emp-incidents">
              {/* Строка раскрывается в сами штрафы (владелец 26.10): свежие сверху,
                  каждый — ссылкой на карточку, история помечена. Список целиком —
                  последней строкой, в разделе штрафов. */}
              <div className="mb-4 rounded-2xl bg-card shadow-sm">
                <details className="group">
                  <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 p-4">
                    <span className="text-sm font-medium tabular-nums">
                      <AppIcon name="warn" className="inline size-4 -translate-y-px" />{" "}
                      {tFormat(locale, "fineTotalOpenCount", { n: totalFines, open: openFines })}
                    </span>
                    <span className="text-sm text-muted-foreground transition group-open:rotate-90">›</span>
                  </summary>
                  {incidentFines.length > 0 && (
                    <ul className="border-t border-border">
                      {incidentFines.map((f) => (
                        <li key={f.id} className="border-b border-border last:border-b-0">
                          <Link
                            prefetch={false}
                            href={`/incidents/fines/${f.id}`}
                            className={`block px-4 py-2.5 ${f.voided_at ? "opacity-60" : ""}`}
                          >
                            <p className="flex items-baseline justify-between gap-3 text-sm">
                              <span className="min-w-0 truncate font-medium">
                                {finePlate(f)}
                                <span className="text-xs font-normal text-muted-foreground">
                                  {" · "}
                                  {formatDate(f.occurred_at, session.organization!.timezone, locale)}
                                </span>
                              </span>
                              {f.amount != null && (
                                <span className="shrink-0 whitespace-nowrap text-sm font-semibold tabular-nums">
                                  {formatNumber(f.amount, locale, 2)} €
                                </span>
                              )}
                            </p>
                            <p className="truncate text-xs text-muted-foreground">
                              {t(locale, FINE_KIND_KEY[f.kind])}
                              {f.case_number ? ` · ${f.case_number}` : ""}
                              {" · "}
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
                    href={`/incidents/fines?driver=${id}`}
                    className="flex min-h-11 items-center justify-between gap-3 border-t border-border px-4 text-sm text-muted-foreground"
                  >
                    <span>{t(locale, "fineOpenInList")}</span>
                    <span>›</span>
                  </Link>
                </details>
              </div>
              {/* ДТП — тем же раскрытием: строки уже загружены для ленты истории
                  (за всё время), вина в заголовке, как там. */}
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
                              {accidentPlate(a) ?? "—"}
                              <span className="text-xs font-normal text-muted-foreground">
                                {" · "}
                                {formatDate(a.occurred_at, session.organization!.timezone, locale)}
                              </span>
                            </p>
                            <p className="truncate text-xs text-muted-foreground">
                              {t(locale, ACCIDENT_FAULT_KEY[a.fault])}
                              {" · "}
                              {t(locale, ACCIDENT_STATUS_KEY[accidentStatus(a)])}
                            </p>
                          </Link>
                        </li>
                      ))}
                    </ul>
                  )}
                  <Link
                    prefetch={false}
                    href={`/incidents/accidents?driver=${id}`}
                    className="flex min-h-11 items-center justify-between gap-3 border-t border-border px-4 text-sm text-muted-foreground"
                  >
                    <span>{t(locale, "accOpenInList")}</span>
                    <span>›</span>
                  </Link>
                </details>
              </div>
            </CardBlock>
          )}

          {canSeeWarenschaden ? (
            <CardBlock id="emp-warenschaden">
              <EmployeeWarenschadenSection
                groups={warenschaden}
                locale={locale}
                orgId={orgId}
                depotNames={new Map(session.depots.map((d) => [d.id, depotLabel(d, t(locale, "depotHead"))]))}
              />
            </CardBlock>
          ) : null}

          <CardBlock id="emp-docs">
            <DocumentsSection
              employeeId={id}
              orgId={orgId}
              fileSubject={e.full_name}
              fileCompany={fileCompanyLabel(session)}
              documents={(documents as EmployeeDocument[]) ?? []}
              fileUrls={docFileUrls}
              today={today}
              locale={locale}
              licenceCategories={e.licence_categories ?? []}
              licenceCountry={e.licence_country ?? null}
              showAdd={false}
              canEdit={canEdit}
            />
          </CardBlock>


          <CardBlock id="emp-absence">
            {canSeeSickLeave ? (
              <SickLeaveSection
                orgId={orgId}
                employeeId={id}
                leaves={sickLeaveList}
                certificateUrls={sickCertUrls}
                canSeeSickNotes={canSeeSickNotes}
                focusLeaveId={typeof sp.leave === "string" ? sp.leave : undefined}
                today={today}
                locale={locale}
                timezone={session.organization.timezone}
                showAdd={false}
                canEdit={canEditSickLeave}
              />
            ) : (
              // Пустой список здесь врал бы: «больничных нет» и «больничные не видны»
              // — разные вещи, и по первому принимают решения.
              <section className="rounded-2xl bg-card p-4 shadow-sm">
                <p className="mb-1 text-sm font-semibold">{t(locale, "sickLeaves")}</p>
                <p className="text-sm text-muted-foreground">{t(locale, "sickProviderBlocked")}</p>
              </section>
            )}
          </CardBlock>

          {sp.notReleased && e.archived_at && (
            <p role="status" className="rounded-2xl bg-amber-50 p-3 text-sm text-amber-900 shadow-sm dark:bg-amber-950/40 dark:text-amber-200">
              {t(locale, "archiveReleaseIncomplete")}
            </p>
          )}
          {sp.accessNotClosed && e.archived_at && (
            <p role="status" className="rounded-2xl bg-amber-50 p-3 text-sm text-amber-900 shadow-sm dark:bg-amber-950/40 dark:text-amber-200">
              {/* Не-админ «Команду и права» не откроет: говорим, кто закроет вход (SEC1a). */}
              {t(locale, isAdmin(session) ? "dismissalAccessNotClosed" : "dismissalAccessNotClosedAsk")}
            </p>
          )}
          {sp.scanNotSaved && e.archived_at && (
            <p role="status" className="rounded-2xl bg-amber-50 p-3 text-sm text-amber-900 shadow-sm dark:bg-amber-950/40 dark:text-amber-200">
              {t(locale, "dismissalScanNotSaved")}
            </p>
          )}

          {showExitBlock && (
            <CardBlock id="emp-exit">
              <section className="rounded-2xl bg-card p-4 shadow-sm">
                {!canEdit ? null : e.archived_at && erased ? (
                  // Стёртого по ст. 17 DSGVO не возвращаем (S2-M5): действие откажет,
                  // а кнопка обещала бы то, чего не будет.
                  <p className="text-sm text-muted-foreground">{t(locale, "employeeErasedNoRestore")}</p>
                ) : e.archived_at ? (
                  <form
                    action={async () => {
                      "use server";
                      await restoreEmployee({ id });
                    }}
                  >
                    <SubmitButton variant="secondary" className="w-full">
                      {t(locale, "restoreEmployee")}
                    </SubmitButton>
                  </form>
                ) : dueTonight ? (
                  // Дата прошла, ночной архив ещё впереди (T4). Отмена — тем же
                  // действием, что и до даты: человек ещё не в архиве.
                  <div className="space-y-3">
                    <div className="rounded-xl border border-danger/40 bg-danger/10 p-3">
                      <p className="text-sm font-semibold text-danger">
                        {tFormat(locale, canSeeDismissal ? "empDismissalInEffect" : "empWorkedUntilBadge", {
                          date: formatDate(e.employed_until, session.organization.timezone, locale),
                        })}
                        {canSeeDismissal && e.termination_type ? ` · ${t(locale, TERMINATION_KEY[e.termination_type])}` : ""}
                      </p>
                      <p className="mt-1 text-xs leading-snug text-muted-foreground">
                        {heldPlates.length
                          ? tFormat(locale, "empDismissalWaitsVehicle", { plate: heldPlates.join(", ") })
                          : t(locale, "empDismissalInEffectHint")}
                      </p>
                      {heldPlates.length > 0 && <ReturnVehicleLink employeeId={id} canReturn={canReturnVehicle} locale={locale} />}
                    </div>
                    {canEdit && (
                      <form
                        action={async () => {
                          "use server";
                          await cancelScheduledDismissal({ id });
                        }}
                      >
                        <SubmitButton variant="secondary" className="w-full">
                          {t(locale, "cancelDismissal")}
                        </SubmitButton>
                      </form>
                    )}
                  </div>
                ) : leaving ? (
                  // Увольнение назначено: формы здесь больше нет. Повторное нажатие
                  // перезаписало бы дату, добавив второй скан и второе событие в журнал,
                  // поэтому путь ровно один — отменить и при необходимости оформить заново.
                  <div className="space-y-3">
                    <div className="rounded-xl border border-danger/40 bg-danger/10 p-3">
                      <p className="text-sm font-semibold text-danger">
                        {/* То же правило, что в списке: слово «увольняется» видит только
                            тот, кто вправе увольнять, остальным — нейтральное «работает
                            до». Иначе один и тот же человек читается на двух экранах
                            по-разному, и решение о приватности обходится вторым экраном. */}
                        {tFormat(locale, canSeeDismissal ? "empLeavingBadge" : "empWorksUntilBadge", {
                          date: formatDate(e.employed_until, session.organization.timezone, locale),
                        })}
                        {canSeeDismissal && e.termination_type ? ` · ${t(locale, TERMINATION_KEY[e.termination_type])}` : ""}
                      </p>
                      <p className="mt-1 text-xs leading-snug text-muted-foreground">
                        {t(locale, "empLeavingBannerHint")}
                      </p>
                      {heldPlates.length > 0 && (
                        <>
                          <p className="mt-1 text-xs leading-snug text-amber-800 dark:text-amber-200">
                            {tFormat(locale, "dismissVehicleScheduledNote", { plate: heldPlates.join(", ") })}
                          </p>
                          <ReturnVehicleLink employeeId={id} canReturn={canReturnVehicle} locale={locale} />
                        </>
                      )}
                    </div>
                    {/* Отмена — по тому же праву, что и само увольнение (`canEdit`), а не
                        по праву видеть основание. Увольнять вправе и автопарк: гард
                        действия у обоих одинаков. Прятать кнопку от того, кто только что
                        нажал «Уволить», значит запереть его в тупике — исправить дату
                        негде, а «Восстановить» появится лишь после ночного архива и
                        технику обратно не закрепит. */}
                    {canEdit && (
                      <form
                        action={async () => {
                          "use server";
                          await cancelScheduledDismissal({ id });
                        }}
                      >
                        <SubmitButton variant="secondary" className="w-full">
                          {t(locale, "cancelDismissal")}
                        </SubmitButton>
                      </form>
                    )}
                  </div>
                ) : (
                  // Двухшаговое увольнение: кнопка → компактная форма с основанием, датой и сканом.
                  // «Сегодня» форма берёт с часов устройства в момент раскрытия (T5): день
                  // сервера устаревает, если карточку открыли до полуночи.
                  <EmployeeDismissal
                    orgId={orgId}
                    employeeId={id}
                    presetDate={e.employed_until}
                    accessNotice={dismissalAccess}
                    callerIsAdmin={isAdmin(session)}
                    heldPlates={heldPlates}
                    canReturnVehicle={canReturnVehicle}
                    aside={canExportData ? <EmployeeDataActions employeeId={id} canExport wide /> : undefined}
                  />
                )}
                {/* Права субъекта данных (DSGVO Art. 15–17): выгрузка / безвозвратное удаление.
                    У работающего выгрузка стоит в паре с «Уволить сотрудника», а стирания
                    нет (решение владельца 29.09): стирают по ст. 17 ушедшего — оно здесь,
                    у сотрудника в архиве, рядом с «Восстановить». Выгрузка — и под
                    read-only подпиской (ответ по ст. 15 фирма обязана дать и тогда);
                    удаление — только админу с правом записи (LM7). */}
                {!dismissPair && (
                  <div className={canEdit ? "mt-3 border-t border-border pt-3" : ""}>
                    <EmployeeDataActions employeeId={id} canExport={canExportData} canErase={canEraseData && !!e.archived_at} />
                  </div>
                )}
              </section>
            </CardBlock>
          )}
        </>
      }
    />
  );
}

/**
 * «Возврат машины» с полосы назначенного увольнения (17.10) — или, без права на
 * автопарк, кого просить. Серверная копия ссылки из формы увольнения.
 */
function ReturnVehicleLink({ employeeId, canReturn, locale }: { employeeId: string; canReturn: boolean; locale: Locale }) {
  return canReturn ? (
    <Link
      prefetch="auto"
      href={returnActHref(employeeId)}
      className="mt-2 inline-flex min-h-11 items-center justify-center gap-1 rounded-xl border border-border bg-card px-3 text-sm font-medium"
    >
      <AppIcon name="key" className="size-4" /> {t(locale, "handoverReturn")}
    </Link>
  ) : (
    <p className="mt-1 text-[11px] leading-snug text-muted-foreground">{t(locale, "dismissVehicleAskFleet")}</p>
  );
}
