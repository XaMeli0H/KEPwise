// Сборщик досье машины (спек § 8). Сервисный ключ, ПОСЛЕ гарда canExportReports.
// Граница — только здесь: RLS обойдён, и других защит у этих запросов нет.
// - Машина ищется в разрешённых локациях (scope.orgIds) — первым запросом.
// - Дочерние строки машины фильтруются по организации САМОЙ машины: переезд (132,
//   150) переписывает organization_id у всех таблиц машины и у их дочерних таблиц,
//   поэтому история машины целиком живёт в её текущей локации.
// - Исключения: имена сотрудников, имена локаций, журнал переездов и снимки импорта —
//   по организациям компании; регламент — по company_id; полисы парка — по
//   разрешённым локациям (полис парка той локации, где машина числилась раньше).
// Метки времени отдаются сырыми; период по timestamptz фильтруют построители.
// Любая ошибка запроса — исключение: частичное досье выглядело бы целым.
import { readAll } from "@/lib/supabase/paged";
import { pageByIds } from "./chunked";
import { loadActOdometerFixes } from "@/lib/fleet/act-odometer";
import { carriedFromName } from "@/lib/fleet/damage-origin";
import { fuelHeadOf } from "@/lib/fuel-audit/fuel-org-server";
import { legacyMonthsFromEntries, mainProductOf, monthlyFuelByVehicle } from "@/lib/fuel-audit/monthly-fuel";
import type { createAdminClient } from "@/lib/supabase/admin";
import type { PersonRow } from "@/lib/reports/people";
import type { FuelProduct, ServicePlanItem, VehicleServicePoint } from "@/types/database";
import type { DossierParams, VehicleDossierRights } from "./params";
import type {
  AssignmentRow, CheckRow, CompletionRow, DamageInspectionRow, DamageMarkRow, DocumentRow, FuelRow,
  HandoverPhotoRow, HandoverRow, MoveRow, OdometerRow, PolicyRow, RepairPartRow, RepairRow, SignatureRow,
  DfzEventRow, StatusEventRow, VehicleAccidentRow, VehicleDossierData, VehicleFineRow, VehicleRow,
} from "./data";

export type AdminDb = ReturnType<typeof createAdminClient>;
export type DossierScope = { orgIds: string[]; companyId: string };

/**
 * Машина нашлась в разрешённых локациях, но её организация не из компании сессии.
 * Маршрут отвечает на это 404 (как на машину вне границы) — по классу, а не по тексту.
 */
export class DossierScopeError extends Error {
  constructor() {
    super("dossier: scope: vehicle org not in company");
    this.name = "DossierScopeError";
  }
}

type Rows = { data: unknown[] | null; error: { message: string } | null };
type Row = Record<string, unknown>;

/** Две записи одного переезда (журнал обеих локаций) пишутся почти одновременно. */
const MOVE_TWIN_MS = 10_000;

export function dedupeMoves(rows: { created_at: string; payload: Row | null }[]): MoveRow[] {
  const out: MoveRow[] = [];
  const sorted = [...rows].sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
  for (const m of sorted) {
    const from = typeof m.payload?.from === "string" ? m.payload.from : null;
    const to = typeof m.payload?.to === "string" ? m.payload.to : null;
    const prev = out[out.length - 1];
    // Близнец — тот же маршрут в пределах секунд. Обратный переезд (to → from) —
    // другой маршрут; повтор того же маршрута без обратного невозможен (same_location).
    if (prev && prev.from === from && prev.to === to && Date.parse(m.created_at) - Date.parse(prev.created_at) < MOVE_TWIN_MS) continue;
    out.push({ created_at: m.created_at, from, to });
  }
  return out;
}

/**
 * Локация машины внутри границы запрашивающего — отдельным дешёвым запросом ДО
 * сборки: право «ДТП и штрафы» считается в локации МАШИНЫ, и узнать её надо
 * раньше, чем читать хоть одну строку ДТП. `null` — машины в границе нет.
 */
export async function findDossierVehicleOrg(db: AdminDb, vehicleId: string, orgIds: string[]): Promise<string | null> {
  if (orgIds.length === 0) return null;
  const { data, error } = await db.from("vehicles").select("organization_id").eq("id", vehicleId).in("organization_id", orgIds).maybeSingle();
  if (error) throw new Error(`dossier: vehicle org: ${error.message}`);
  return (data?.organization_id as string | undefined) ?? null;
}

/** Права по умолчанию — ничего лишнего: забытый аргумент не открывает ДТП и штрафы. */
const NO_RIGHTS: VehicleDossierRights = { incidents: false };

export async function collectVehicleDossier(
  db: AdminDb,
  scope: DossierScope,
  params: DossierParams,
  rights: VehicleDossierRights = NO_RIGHTS,
): Promise<VehicleDossierData | null> {
  // Нет разрешённых локаций — нечего и искать; `in.()` PostgREST не разобрал бы.
  if (scope.orgIds.length === 0) return null;
  const { data: vehicle, error: vehicleError } = await db
    .from("vehicles")
    .select("id, organization_id, plate_number, make, model, year, vin, current_odometer, status, fuel_type, assigned_employee_id, is_archived, archived_at, created_at")
    .eq("id", params.vehicleId)
    .in("organization_id", scope.orgIds)
    .maybeSingle();
  if (vehicleError) throw new Error(`dossier: vehicles: ${vehicleError.message}`);
  if (!vehicle) return null;
  const org = vehicle.organization_id as string;
  const fuelHead = await fuelHeadOf(org);
  const vid = vehicle.id as string;
  const page = (build: (from: number, to: number) => PromiseLike<Rows>) => readAll<unknown>(build);
  const none: Promise<Rows> = Promise.resolve({ data: [], error: null });
  const must = <T,>(table: string, r: Rows): T[] => {
    if (r.error) throw new Error(`dossier: ${table}: ${r.error.message}`);
    return (r.data ?? []) as T[];
  };

  // Первый круг: машина и компания. Организации компании — не растущая таблица.
  const [companyOrgs, assignments, handovers, inspections, odometer, repairs, fuel, fuelTx, documents, policies, checks, statusEvents, points, dRepairs, dfzEvents] = await Promise.all([
    db.from("organizations").select("id, name, location_name, parent_id, timezone").or(`id.eq.${scope.companyId},parent_id.eq.${scope.companyId}`),
    page((f, t) => db.from("vehicle_assignments").select("id, employee_id, assigned_at, released_at, start_known, end_known").eq("organization_id", org).eq("vehicle_id", vid).order("assigned_at").order("id").range(f, t)),
    page((f, t) => db.from("vehicle_handovers").select("id, from_employee_id, to_employee_id, odometer_km, reason, reason_note, fuel_percent, submitted_at").eq("organization_id", org).eq("vehicle_id", vid).eq("status", "submitted").order("submitted_at").order("id").range(f, t)),
    page((f, t) => db.from("vehicle_damage_inspections").select("id, status, created_at, submitted_at, origin").eq("organization_id", org).eq("vehicle_id", vid).neq("status", "draft").order("created_at").order("id").range(f, t)),
    // Аннулированные показания (157) — вне досье: это документ на 10 лет, он уходит
    // страховой и покупателю, и стёртая опечатка «999 999 км» в нём хуже отсутствия строки.
    page((f, t) => db.from("vehicle_odometer_entries").select("odometer, recorded_at, source").eq("organization_id", org).eq("vehicle_id", vid).is("voided_at", null).order("recorded_at").order("id").range(f, t)),
    page((f, t) => db.from("repairs").select("id, occurred_on, description, status, kind, labor_cost, odometer, invoice_number, is_external, service_name, cancel_reason").eq("organization_id", org).eq("vehicle_id", vid).order("occurred_on").order("id").range(f, t)),
    // Старый месячный журнал: читается только за месяцы, где заправок нет (monthlyFuelByVehicle).
    page((f, t) => db.from("fuel_entries").select("period_month, odometer, liters").eq("organization_id", org).eq("vehicle_id", vid).order("period_month").order("id").range(f, t)),
    // Заправки лежат в голове компании (230), а не в локации машины. Аннулированные не в счёте.
    page((f, t) => db.from("fuel_transactions").select("occurred_local, occurred_at, liters, product, net_amount").eq("organization_id", fuelHead).eq("vehicle_id", vid).is("voided_at", null).order("occurred_at").order("id").range(f, t)),
    page((f, t) => db.from("vehicle_documents").select("doc_type, number, issued_on, expires_on, file_path").eq("organization_id", org).eq("vehicle_id", vid).order("issued_on").order("id").range(f, t)),
    // Полисы машины и полисы парка разрешённых локаций; какие из них относятся к
    // машине по времени и локации — решает построитель раздела.
    page((f, t) => db.from("insurance_policies").select("id, organization_id, scope, vehicle_id, kind, insurer, policy_number, starts_on, expires_on, status, coverage_amount, deductible").in("organization_id", scope.orgIds).or(`vehicle_id.eq.${vid},scope.eq.fleet`).order("starts_on").order("id").range(f, t)),
    // Перенос срока огнетушителя из связанной фирмы (237, origin = 'transfer') — не обход.
    page((f, t) => db.from("vehicle_inspections").select("inspected_on, odometer, condition, notes").eq("organization_id", org).eq("vehicle_id", vid).is("voided_at", null).eq("origin", "inspection").order("inspected_on").order("id").range(f, t)),
    page((f, t) => db.from("vehicle_status_events").select("previous_status, new_status, event_type, created_at, comment").eq("organization_id", org).eq("vehicle_id", vid).order("created_at").order("id").range(f, t)),
    // Регламент живёт на компании (143): точки машины — по company_id, у переезда не переносятся.
    page((f, t) => db.from("vehicle_service_points").select("*").eq("company_id", scope.companyId).eq("vehicle_id", vid).order("item_id").range(f, t)),
    page((f, t) => db.from("vehicle_damage_repairs").select("id, repaired_at, actual_cost, note").eq("organization_id", org).eq("vehicle_id", vid).order("repaired_at").order("id").range(f, t)),
    // Журнал Digitaler Fahrzeugschein (283): отменённые остаются — в разделе они помечены.
    page((f, t) => db.from("vehicle_dfz_events").select("kind, employee_id, occurred_on, note, voided_at").eq("organization_id", org).eq("vehicle_id", vid).order("occurred_on").order("created_at").order("id").range(f, t)),
  ]);
  const orgRows = must<Row>("organizations", companyOrgs);
  const companyOrgIds = orgRows.map((o) => o.id as string);
  const company = orgRows.find((o) => o.id === scope.companyId);
  const handoverRows = must<HandoverRow>("vehicle_handovers", handovers);
  const inspectionRows = must<DamageInspectionRow>("vehicle_damage_inspections", inspections);
  const repairRows = must<RepairRow>("repairs", repairs);
  const dRepairRows = must<Omit<VehicleDossierData["damageRepairs"][number], "mark_ids">>("vehicle_damage_repairs", dRepairs);
  const hIds = handoverRows.map((h) => h.id);
  const iIds = inspectionRows.map((i) => i.id);
  const rIds = repairRows.map((r) => r.id);
  const drIds = dRepairRows.map((r) => r.id);
  // Регламент и имя компании читаются по scope.companyId — он обязан быть компанией
  // проверенной машины. Иначе чужой регламент и «пустое имя, Берлин» молча попали бы в досье.
  if (!company || !companyOrgIds.includes(org)) throw new DossierScopeError();

  // ДТП и штрафы — только при праве в локации машины и только если раздел отмечен.
  // Едут за машиной при переезде (162, 164) — поэтому по организации машины.
  const wantIncidents = (id: "accidents" | "fines") => rights.incidents && params.sections.includes(id);
  // Запрос стартует вместе со вторым кругом (одной волной), ждём его после.
  const incidentsWave = Promise.all([
    wantIncidents("accidents")
      ? page((f, t) => db.from("accidents").select("id, occurred_at, driver_id, fault, insurer_reported_on, settled_on, report_path, voided_at").eq("organization_id", org).eq("vehicle_id", vid).order("occurred_at").order("id").range(f, t))
      : none,
    wantIncidents("fines")
      ? page((f, t) => db.from("fines").select("id, occurred_at, kind, amount, authority, case_number, driver_id, driver_name, driver_unresolved, forwarded_on, paid_on, appealed_on, voided_at").eq("organization_id", org).eq("vehicle_id", vid).order("occurred_at").order("id").range(f, t))
      : none,
  ]);

  // Снимок повреждений, перенесённый передачей из связанной фирмы (237): из какой фирмы —
  // по журналу передач, где эта машина получатель (только названия). Запрос — лишь если
  // снимок есть, и вместе со вторым кругом. У журнала нет organization_id: граница —
  // разрешённые локации как получатель и сама машина (не только нынешняя локация:
  // после передачи машину могли перевезти между локациями получателя).
  const carriedWave = inspectionRows.some((i) => i.origin === "transfer")
    ? page((f, t) => db.from("company_transfers").select("transferred_at, source_name").eq("kind", "vehicle").in("target_org", scope.orgIds).eq("target_id", vid).order("transferred_at").order("id").range(f, t))
    : none;

  // Исправления пробега актов (221) — вместе со вторым кругом, одной волной.
  const actFixesWave = loadActOdometerFixes(db, org, hIds);

  // Второй круг: дочерние строки по id родителей первого круга. Пустые id — без
  // запроса (PostgREST на `in.()` отвечает ошибкой разбора); id идут порциями по 100
  // (chunked.ts) — иначе у машины с сотнями актов адрес запроса упирался в 414.
  const [hSigs, hPhotos, hHashes, marks, completions, dSigs, dHashesI, dHashesR, items, parts, planItems, employees, snaps, moves, fuelOdometer] = await Promise.all([
    pageByIds(hIds, (part) => readAll<unknown>((f, t) => db.from("vehicle_handover_signatures").select("id, handover_id, role, signer_employee_id, signature_path, signed_at").eq("organization_id", org).in("handover_id", part).order("signed_at").order("id").range(f, t))),
    pageByIds(hIds, (part) => readAll<unknown>((f, t) => db.from("vehicle_handover_photos").select("id, handover_id, photo_path, note").eq("organization_id", org).in("handover_id", part).order("created_at").order("id").range(f, t))),
    pageByIds(hIds, (part) => readAll<unknown>((f, t) => db.from("vehicle_handover_report_hashes").select("handover_id, report_html_sha256").eq("organization_id", org).in("handover_id", part).order("created_at").order("id").range(f, t))),
    pageByIds(iIds, (part) => readAll<unknown>((f, t) => db.from("vehicle_damage_marks").select("id, inspection_id, view, zone_id, label, severity, comment, photo_url, damage_type, mark_kind, points").eq("organization_id", org).in("inspection_id", part).order("created_at").order("id").range(f, t))),
    pageByIds(iIds, (part) => readAll<unknown>((f, t) => db.from("vehicle_damage_inspection_completions").select("inspection_id, fault, culprit_employee_id, other_party_name, other_party_plate, other_party_insurer, repair_cost_estimate").eq("organization_id", org).in("inspection_id", part).order("created_at").order("id").range(f, t))),
    pageByIds(iIds, (part) => readAll<unknown>((f, t) => db.from("vehicle_damage_signatures").select("id, inspection_id, role, signer_employee_id, signature_path, signed_at").eq("organization_id", org).in("inspection_id", part).order("signed_at").order("id").range(f, t))),
    // Хеши актов осмотров и актов ремонта повреждений — два семейства запросов (у строки
    // ровно один из двух id, 046), а не один or со всеми id: or в адресе упирался в 414.
    pageByIds(iIds, (part) => readAll<unknown>((f, t) => db.from("vehicle_damage_report_hashes").select("inspection_id, repair_id, sha256").eq("organization_id", org).in("inspection_id", part).order("created_at").order("id").range(f, t))),
    pageByIds(drIds, (part) => readAll<unknown>((f, t) => db.from("vehicle_damage_report_hashes").select("inspection_id, repair_id, sha256").eq("organization_id", org).in("repair_id", part).order("created_at").order("id").range(f, t))),
    // Позиции ремонтов повреждений — по id ремонтов (у позиции нет vehicle_id).
    pageByIds(drIds, (part) => readAll<unknown>((f, t) => db.from("vehicle_damage_repair_items").select("repair_id, mark_id").eq("organization_id", org).in("repair_id", part).order("id").range(f, t))),
    // Живые запчасти ремонтов (убранные — `removed_at` — в документ не идут); граница — организация
    // машины и id её ремонтов (запчасть переезжает вместе с ремонтом, 249).
    pageByIds(rIds, (part) => readAll<unknown>((f, t) => db.from("repair_parts").select("repair_id, name, quantity, unit, unit_price, price_known, line_total").eq("organization_id", org).in("repair_id", part).is("removed_at", null).order("created_at").order("id").range(f, t))),
    page((f, t) => db.from("service_plan_items").select("*").eq("company_id", scope.companyId).order("title").order("id").range(f, t)),
    page((f, t) => db.from("employees").select("id, full_name, archive_reason").in("organization_id", companyOrgIds).order("id").range(f, t)),
    vehicle.is_archived
      ? page((f, t) => db.from("import_row_snapshots").select("run_id").in("organization_id", companyOrgIds).eq("table_name", "vehicles").eq("record_id", vid).is("before", null).order("id").range(f, t))
      : none,
    // Переезд пишется в журнал ОБЕИХ локаций (depots.ts moveTo), поэтому — по всей компании, с дедупликацией ниже.
    page((f, t) => db.from("audit_log").select("created_at, payload").in("organization_id", companyOrgIds).eq("entity_type", "vehicle").eq("entity_id", vid).eq("action", "moved_location").order("created_at").order("id").range(f, t)),
    // Показания пробега для расхода топлива — по ВСЕМ локациям компании, как их читает аудит
    // (findings-server.ts): расход в досье и находка в аудите обязаны считаться по одним точкам.
    // Раздел «Пробег» досье по-прежнему печатает журнал локации машины (первый круг).
    page((f, t) => db.from("vehicle_odometer_entries").select("odometer, recorded_at, source").in("organization_id", companyOrgIds).eq("vehicle_id", vid).is("voided_at", null).order("recorded_at").order("id").range(f, t)),
  ]);

  const [accidents, fines] = await incidentsWave;
  const carriedJournal = must<{ transferred_at: string; source_name: string }>("company_transfers", await carriedWave);
  const actFixes = await actFixesWave;

  // Откат импорта: машина создана загрузкой (снимок «до» пуст), которую потом откатили.
  const runIds = [...new Set(must<{ run_id: string }>("import_row_snapshots", snaps).map((s) => s.run_id))];
  let importRolledBack = false;
  if (runIds.length) {
    const { data: runs, error } = await db.from("import_runs").select("id").in("organization_id", companyOrgIds).in("id", runIds).not("rolled_back_at", "is", null).limit(1);
    if (error) throw new Error(`dossier: import_runs: ${error.message}`);
    importRolledBack = (runs ?? []).length > 0;
  }

  const toSig = (rows: Row[], parent: "handover_id" | "inspection_id"): SignatureRow[] =>
    rows.map((r) => ({
      id: r.id as string, parent_id: r[parent] as string, role: r.role as string,
      signer_employee_id: (r.signer_employee_id as string | null) ?? null,
      signature_path: r.signature_path as string, signed_at: r.signed_at as string,
    }));
  const itemRows = must<{ repair_id: string; mark_id: string }>("vehicle_damage_repair_items", items);

  // Топливо по месяцам — из заправок (все продукты: основное топливо с км и расходом, остальные —
  // только литрами). Километры — по уже прочитанному журналу одометра.
  const mainProduct = mainProductOf(vehicle.fuel_type as VehicleRow["fuel_type"]);
  const legacyRows = must<{ period_month: string; odometer: number | null; liters: number }>("fuel_entries", fuel);
  const legacyOdometer = new Map(legacyRows.map((r) => [r.period_month.slice(0, 7), r.odometer]));
  const monthly = monthlyFuelByVehicle(
    must<{ occurred_local: string; occurred_at: string; liters: number; product: FuelProduct; net_amount: number | null }>("fuel_transactions", fuelTx),
    must<OdometerRow>("vehicle_odometer_entries", fuelOdometer).map((r) => ({ recordedAt: r.recorded_at, odometer: Number(r.odometer), source: r.source })),
    legacyMonthsFromEntries(legacyRows),
    mainProduct,
    company.timezone as string,
  );
  const fuelMonths: FuelRow[] = monthly.map((m) => ({
    period_month: `${m.month}-01`, product: m.product, liters: m.liters, km: m.km, per100: m.per100, source: m.source, estimated: m.estimated === true,
    odometer: m.source === "entries" ? (legacyOdometer.get(m.month) ?? null) : null,
  }));

  return {
    vehicle: vehicle as VehicleRow,
    company: { id: scope.companyId, name: (company?.name as string) ?? "", timezone: (company?.timezone as string) ?? "Europe/Berlin" },
    locationNames: new Map(orgRows.map((o) => [o.id as string, (o.location_name as string | null) || (o.name as string)])),
    people: must<PersonRow>("employees", employees),
    assignments: must<AssignmentRow>("vehicle_assignments", assignments),
    handovers: handoverRows.map((h) => {
      const fix = actFixes.get(h.id);
      return { ...h, odometer_fix: fix ? { correctKm: fix.correctKm, reason: fix.reason } : null };
    }),
    handoverSignatures: toSig(must<Row>("vehicle_handover_signatures", hSigs), "handover_id"),
    handoverPhotos: must<HandoverPhotoRow>("vehicle_handover_photos", hPhotos),
    handoverHashes: must<{ handover_id: string; report_html_sha256: string }>("vehicle_handover_report_hashes", hHashes),
    inspections: inspectionRows.map((i) =>
      i.origin === "transfer"
        ? { ...i, carried_from: carriedFromName(i.submitted_at ?? i.created_at, carriedJournal) }
        : i,
    ),
    marks: must<DamageMarkRow>("vehicle_damage_marks", marks),
    completions: must<CompletionRow>("vehicle_damage_inspection_completions", completions),
    damageSignatures: toSig(must<Row>("vehicle_damage_signatures", dSigs), "inspection_id"),
    damageRepairs: dRepairRows.map((r) => ({ ...r, mark_ids: itemRows.filter((i) => i.repair_id === r.id).map((i) => i.mark_id) })),
    damageHashes: [...must<{ inspection_id: string | null; repair_id: string | null; sha256: string }>("vehicle_damage_report_hashes", dHashesI), ...must<{ inspection_id: string | null; repair_id: string | null; sha256: string }>("vehicle_damage_report_hashes", dHashesR)],
    odometer: must<OdometerRow>("vehicle_odometer_entries", odometer),
    repairs: repairRows.map((r) => ({ ...r, labor_cost: Number(r.labor_cost) })),
    repairParts: must<RepairPartRow>("repair_parts", parts).map((x) => ({ ...x, quantity: Number(x.quantity), unit_price: Number(x.unit_price) })),
    servicePlanItems: must<ServicePlanItem>("service_plan_items", planItems),
    servicePoints: must<VehicleServicePoint>("vehicle_service_points", points),
    fuel: fuelMonths,
    documents: must<DocumentRow>("vehicle_documents", documents),
    policies: must<PolicyRow>("insurance_policies", policies),
    checks: must<CheckRow>("vehicle_inspections", checks),
    statusEvents: must<StatusEventRow>("vehicle_status_events", statusEvents),
    dfzEvents: must<DfzEventRow>("vehicle_dfz_events", dfzEvents),
    moves: dedupeMoves(must<{ created_at: string; payload: Row | null }>("audit_log", moves)),
    incidentsAllowed: rights.incidents,
    accidents: must<VehicleAccidentRow>("accidents", accidents),
    fines: must<VehicleFineRow>("fines", fines),
    importRolledBack,
  };
}
