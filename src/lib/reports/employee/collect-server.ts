// Сборщик досье сотрудника — зеркало collect-server.ts досье машины.
// Сервисный ключ, ПОСЛЕ гарда canExportReports. Граница — только здесь: RLS обойдён,
// и других защит у этих запросов нет.
// - Человек ищется в разрешённых локациях (scope.orgIds) — первым запросом.
// - Кадровые строки человека (отпуска, больничные, документы, туры, инструктажи)
//   фильтруются по организации САМОГО человека: переезд между локациями
//   переписывает у них organization_id.
// - Штрафы, ДТП, закрепления, акты передач и передачи карт с человеком НЕ едут:
//   штраф и ДТП остаются в локации, где случились, акт и закрепление — едут с
//   машиной, передача карты — с картой. Они читаются по всем локациям компании по
//   id человека (ночной аудит 27.09, S3-M5): после переезда досье иначе теряло их.
//   Право на них считается в локации человека (решение «Личное дело…»).
// - Имена коллег, подписи машин и карт, имена локаций — тоже по организациям
//   компании (машина из штрафа могла переехать раньше человека).
// - Больничные читаются, только когда право на них есть (rights.sickLeave, ст. 9 DSGVO):
//   не «прочитали и не показали», а не прочитали вовсе.
// Метки времени отдаются сырыми; период по timestamptz фильтруют построители.
// Любая ошибка запроса — исключение: частичное досье выглядело бы целым.
import { readAll } from "@/lib/supabase/paged";
import { loadActOdometerFixes } from "@/lib/fleet/act-odometer";
import type { createAdminClient } from "@/lib/supabase/admin";
import type { PersonRow } from "@/lib/reports/people";
import type { EmployeeDossierParams, EmployeeDossierRights } from "./params";
import type {
  AccidentRow, AssignmentRow, BriefingRow, CardHandoverRow, CardLabelRow, DocumentRow, EmployeeDossierData,
  EmployeeRow, FineRow, HandoverRow, LeaveRow, SickLeaveRow, TourRow, VehicleLabelRow,
} from "./data";

export type AdminDb = ReturnType<typeof createAdminClient>;
export type EmployeeDossierScope = { orgIds: string[]; companyId: string };

/**
 * Человек нашёлся в разрешённых локациях, но его организация не из компании сессии.
 * Маршрут отвечает на это 404 (как на человека вне границы) — по классу, а не по тексту.
 */
export class EmployeeDossierScopeError extends Error {
  constructor() {
    super("dossier: scope: employee org not in company");
    this.name = "EmployeeDossierScopeError";
  }
}

type Rows = { data: unknown[] | null; error: { message: string } | null };
type Row = Record<string, unknown>;

/**
 * Локация, где работает сотрудник, — внутри границы запрашивающего.
 * `null` — человека там нет (чужая фирма, чужое депо или опечатка в адресе).
 *
 * Отдельным дешёвым запросом ДО сборки: состав досье считается по правам в ЕГО
 * локации, а не в активной, и узнать эту локацию надо раньше, чем читать хоть
 * одну его строку. Иначе больничные (ст. 9 DSGVO) читались бы «на всякий
 * случай» и только потом отбрасывались — то есть читались бы.
 */
export async function findDossierEmployeeOrg(
  db: AdminDb,
  employeeId: string,
  orgIds: string[],
): Promise<string | null> {
  if (orgIds.length === 0) return null;
  const { data, error } = await db
    .from("employees")
    .select("organization_id")
    .eq("id", employeeId)
    .in("organization_id", orgIds)
    .maybeSingle();
  if (error) throw new Error(`dossier: employee org: ${error.message}`);
  return (data?.organization_id as string | undefined) ?? null;
}

/**
 * Членство ЗАПРАШИВАЮЩЕГО в локации сотрудника. Сервисным ключом и только после
 * гарда `canExportReports`: свои строки прав человек через RLS видит не во всех
 * локациях. Чтение сужено до его собственного `user_id`.
 */
export async function findDossierMembership(
  db: AdminDb,
  userId: string,
  orgId: string,
): Promise<{ is_owner: boolean; is_active: boolean; module_access: Record<string, unknown> | null } | null> {
  const { data, error } = await db
    .from("organization_members")
    .select("is_owner, is_active, module_access")
    .eq("user_id", userId)
    .eq("organization_id", orgId)
    .maybeSingle();
  // Fail-closed: без ответа базы права не угадываем.
  if (error) throw new Error(`dossier: membership: ${error.message}`);
  if (!data) return null;
  return {
    is_owner: Boolean(data.is_owner),
    is_active: Boolean(data.is_active),
    module_access: (data.module_access as Record<string, unknown> | null) ?? null,
  };
}

// Один литерал строкой (не конкатенация): postgrest-js выводит тип строки select()
// из ЛИТЕРАЛЬНОГО типа шаблонной строки — склейка через «+» стирает его до обычного
// `string`, и весь результат схлопывается в `GenericStringError`.
const EMPLOYEE_COLUMNS = `id, organization_id, full_name, employee_code, job_role, employment_type, is_driver,
  is_active, is_flex, employed_since, internship_started_on, employed_until, termination_type, route_type,
  extra_km, archived_at, archive_reason, created_at`;

export async function collectEmployeeDossier(
  db: AdminDb,
  scope: EmployeeDossierScope,
  params: EmployeeDossierParams,
  rights: EmployeeDossierRights,
): Promise<EmployeeDossierData | null> {
  // Нет разрешённых локаций — нечего и искать; `in.()` PostgREST не разобрал бы.
  if (scope.orgIds.length === 0) return null;
  const [{ data: employee, error: employeeError }, companyOrgs] = await Promise.all([
    db
      .from("employees")
      .select(EMPLOYEE_COLUMNS)
      .eq("id", params.employeeId)
      .in("organization_id", scope.orgIds)
      .maybeSingle(),
    db.from("organizations").select("id, name, location_name, parent_id, timezone, vacation_week, federal_state").or(`id.eq.${scope.companyId},parent_id.eq.${scope.companyId}`),
  ]);
  if (employeeError) throw new Error(`dossier: employees: ${employeeError.message}`);
  if (!employee) return null;
  const org = employee.organization_id as string;
  const eid = employee.id as string;
  const page = (build: (from: number, to: number) => PromiseLike<Rows>) => readAll<unknown>(build);
  const none: Promise<Rows> = Promise.resolve({ data: [], error: null });
  const must = <T,>(table: string, r: Rows): T[] => {
    if (r.error) throw new Error(`dossier: ${table}: ${r.error.message}`);
    return (r.data ?? []) as T[];
  };
  const want = (id: EmployeeDossierParams["sections"][number]) => params.sections.includes(id);
  // Хронология собирает события ВСЕХ разделов, поэтому при ней читаем всё, на что есть право.
  const timeline = want("timeline");
  const needAbsences = timeline || want("absences");
  const needFines = (timeline || want("fines")) && rights.incidents;
  const needAccidents = (timeline || want("accidents")) && rights.incidents;
  const needHandovers = timeline || want("handovers");
  const needDocuments = timeline || want("documents");
  const needBriefings = timeline || want("briefings");

  const orgRows = must<Row>("organizations", companyOrgs);
  const companyOrgIds = orgRows.map((o) => o.id as string);
  const company = orgRows.find((o) => o.id === scope.companyId);
  // Имя компании и настройки отпуска читаются по scope.companyId — он обязан быть
  // компанией проверенного человека. Иначе чужая настройка недели молча попала бы в досье.
  // Проверка ДО чтения строк человека: их фильтр — локации этой компании.
  if (!company || !companyOrgIds.includes(org)) throw new EmployeeDossierScopeError();

  // Первый круг: компания, справочники подписей и сами строки человека.
  const [vehicles, cards, tours, currentVehicles, leaves, sick, fines, accidents, assignments, handovers, cardHandovers, documents, briefings] =
    await Promise.all([
      // Подписи машин и карт — по всей компании: машина из штрафа могла переехать.
      page((f, t) => db.from("vehicles").select("id, fleet_number, plate_number").in("organization_id", companyOrgIds).order("fleet_number").order("id").range(f, t)),
      page((f, t) => db.from("fuel_cards").select("id, card_number").in("organization_id", companyOrgIds).order("card_number").order("id").range(f, t)),
      page((f, t) => db.from("tours").select("id, tour_number, zone, is_active").eq("organization_id", org).eq("assigned_employee_id", eid).order("tour_number").order("id").range(f, t)),
      page((f, t) => db.from("vehicles").select("id").eq("organization_id", org).eq("assigned_employee_id", eid).eq("is_archived", false).order("id").range(f, t)),
      needAbsences
        ? page((f, t) => db.from("leaves").select("id, leave_type, status, starts_on, ends_on, note").eq("organization_id", org).eq("employee_id", eid).order("starts_on").order("id").range(f, t))
        : none,
      needAbsences && rights.sickLeave
        ? page((f, t) => db.from("sick_leaves").select("id, starts_on, ends_on, note").eq("organization_id", org).eq("employee_id", eid).order("starts_on").order("id").range(f, t))
        : none,
      needFines
        ? page((f, t) => db.from("fines").select("id, vehicle_id, occurred_at, kind, amount, authority, case_number, forwarded_on, paid_on, appealed_on, driver_id, driver_unresolved, voided_at, void_reason").in("organization_id", companyOrgIds).eq("driver_id", eid).order("occurred_at").order("id").range(f, t))
        : none,
      needAccidents
        ? page((f, t) => db.from("accidents").select("id, vehicle_id, occurred_at, fault, insurer_reported_on, settled_on, report_path, voided_at, location_text").in("organization_id", companyOrgIds).eq("driver_id", eid).order("occurred_at").order("id").range(f, t))
        : none,
      needHandovers
        ? page((f, t) => db.from("vehicle_assignments").select("id, vehicle_id, assigned_at, released_at, start_known, end_known").in("organization_id", companyOrgIds).eq("employee_id", eid).order("assigned_at").order("id").range(f, t))
        : none,
      // Человек мог и получать машину, и сдавать её — обе стороны его истории.
      needHandovers
        ? page((f, t) => db.from("vehicle_handovers").select("id, vehicle_id, from_employee_id, to_employee_id, odometer_km, reason, reason_note, submitted_at").in("organization_id", companyOrgIds).eq("status", "submitted").or(`from_employee_id.eq.${eid},to_employee_id.eq.${eid}`).order("submitted_at").order("id").range(f, t))
        : none,
      needHandovers
        ? page((f, t) => db.from("fuel_card_handovers").select("id, card_id, action, occurred_on, note").in("organization_id", companyOrgIds).eq("employee_id", eid).is("voided_at", null).order("occurred_on").order("id").range(f, t))
        : none,
      needDocuments
        ? page((f, t) => db.from("employee_documents").select("id, doc_type, number, issued_on, expires_on, file_path").eq("organization_id", org).eq("employee_id", eid).order("issued_on").order("id").range(f, t))
        : none,
      // Шапка ведомости приезжает join'ом (`!inner` по briefing_id) — как в query.ts инструктажей.
      needBriefings
        ? page((f, t) => db.from("staff_briefing_participants").select("id, status, signed_at, cycle_months, staff_briefings!inner(id, category, title, briefing_date, status)").eq("organization_id", org).eq("employee_id", eid).order("id").range(f, t))
        : none,
    ]);

  // Второй круг: имена людей — только когда в документе есть чужая сторона.
  const people = await readAll<PersonRow>((f, t) =>
    db.from("employees").select("id, full_name, archive_reason").in("organization_id", companyOrgIds).order("id").range(f, t),
  );
  if (people.error) throw new Error(`dossier: employees names: ${people.error.message}`);

  const briefingRows = must<Row>("staff_briefing_participants", briefings).map((r): BriefingRow => {
    const parentRaw = r.staff_briefings;
    const parent = (Array.isArray(parentRaw) ? parentRaw[0] : parentRaw) as Row;
    return {
      participant_id: r.id as string,
      briefing_id: parent.id as string,
      category: parent.category as BriefingRow["category"],
      title: parent.title as string,
      briefing_date: parent.briefing_date as string,
      briefing_status: parent.status as BriefingRow["briefing_status"],
      participant_status: r.status as BriefingRow["participant_status"],
      signed_at: (r.signed_at as string | null) ?? null,
      cycle_months: r.cycle_months as number,
    };
  });

  // Исправления пробега актов (221): «~~неверное~~ → верное» в досье человека.
  const handoverRows = must<HandoverRow>("vehicle_handovers", handovers);
  const actFixes = await loadActOdometerFixes(db, companyOrgIds, handoverRows.map((h) => h.id));

  return {
    employee: employee as EmployeeRow,
    rights,
    company: {
      id: scope.companyId,
      name: (company.name as string) ?? "",
      timezone: (company.timezone as string) ?? "Europe/Berlin",
      // Неделя списания — настройка КОМПАНИИ (134), земля — локации человека (148).
      vacationWeek: (company.vacation_week as string | null) ?? null,
      federalState: (orgRows.find((o) => o.id === org)?.federal_state as string | null) ?? (company.federal_state as string | null) ?? null,
    },
    locationNames: new Map(orgRows.map((o) => [o.id as string, (o.location_name as string | null) || (o.name as string)])),
    people: people.data,
    vehicles: must<VehicleLabelRow>("vehicles", vehicles),
    cards: must<CardLabelRow>("fuel_cards", cards),
    currentVehicleIds: must<{ id: string }>("vehicles current", currentVehicles).map((v) => v.id),
    tours: must<TourRow>("tours", tours),
    leaves: must<LeaveRow>("leaves", leaves),
    sickLeaves: must<SickLeaveRow>("sick_leaves", sick),
    fines: must<FineRow>("fines", fines),
    accidents: must<AccidentRow>("accidents", accidents),
    assignments: must<AssignmentRow>("vehicle_assignments", assignments),
    handovers: handoverRows.map((h) => {
      const fix = actFixes.get(h.id);
      return { ...h, odometer_fix: fix ? { correctKm: fix.correctKm, reason: fix.reason } : null };
    }),
    cardHandovers: must<CardHandoverRow>("fuel_card_handovers", cardHandovers),
    documents: must<DocumentRow>("employee_documents", documents),
    briefings: briefingRows,
  };
}
