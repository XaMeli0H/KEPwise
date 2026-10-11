// src/lib/fuel-audit/audit-export-server.ts — выборки для выгрузки «Аудит за период».
//
// Читает клиентом ВЫГРУЗКИ (`beginReportExport`), а не сессией: право «Отчёты» без права
// модуля даёт сервисный ключ, и тогда фильтр по организации здесь — единственная граница.
// Поэтому `organization_id` стоит в каждом запросе этого файла.
//
// Ничего не пишет: выгрузка — это чтение, и человеку с правом «просмотр» она открыта.
//
// С 230 находки и заправки одни на фирму и лежат под головой компании (`fuelHeadOf` от
// локации выгрузки). Машины, карты и водители живут в локациях: своё — фильтром локации,
// остальное — функцией компании `fuel_company_labels` (только uuid из находок фирмы).
import { readAll } from "@/lib/supabase/paged";
import type { ReportDb } from "@/lib/reports/export-db-server";
import type { PersonRow } from "@/lib/reports/people";
import type { FindingRow } from "./findings-query";
import type { Period } from "./period";
import { findingMonth, type MonthKey } from "./month";
import { closedMonthColumns } from "./audit-export-rows";
import { loadMonthViews } from "./month-server";
import { companyLabels } from "./company-labels";
import { fuelHeadOf } from "./fuel-org-server";

const FINDING_COLUMNS =
  "id, rule, severity, subject_kind, transaction_id, vehicle_id, card_id, period_from, period_to, " +
  "details, status, note, status_by, status_at, first_seen_at, last_seen_at, resolved_gone";

/** По столько идентификаторов в один `in(...)`: длинный адрес PostgREST отвергает целиком. */
const ID_CHUNK = 100;

export type VehicleLabelRow = { fleet_number: string; plate_number: string };
export type CardLabelRow = { card_number: string; label: string };

export type AuditExportData = {
  findings: FindingRow[];
  vehicles: Map<string, VehicleLabelRow>;
  cards: Map<string, CardLabelRow>;
  /** Строки сотрудников для обезличивания (`createPeople`, решение 47). */
  people: PersonRow[];
  /** id находки → id сотрудника её заправки; иного водителя у находки нет. */
  driverByFinding: Map<string, string>;
  /** id находки → месяц («2026-09»); у находки без месяца (настройка бака) записи нет. */
  monthByFinding: Map<string, MonthKey>;
  /** Месяц → кто и когда закрыл; только месяцы, закрытые сейчас (открытые снова — без записи). */
  monthClosed: Map<MonthKey, { by: string | null; at: string | null }>;
};

/**
 * Граница читателя с одним правом «Отчёты» (сервисный ключ выгрузки, см. роут):
 *   • `keep` — какие находки ему положены (машины и карты своих локаций). Отбор идёт СРАЗУ
 *     после чтения находок, до заправок, подписей и месяцев: загрузчик месяцев читает
 *     служебным ключом, и месяц, в котором у читателя нет ни одной находки, ему читать незачем;
 *   • `closerNames: false` — имя закрывшего месяц в файл не идёт (месяц и дата остаются).
 * Читателю с правом «Топливо» ничего не передают: всё топливо фирмы — его.
 */
export type AuditExportOpts = { keep?: (finding: FindingRow) => boolean; closerNames?: boolean };

function failed(what: string, error: { message: string } | null): void {
  if (error) throw new Error(`fuel-audit export ${what}: ${error.message}`);
}

function chunks<T>(list: readonly T[], size = ID_CHUNK): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

export async function loadAuditExport(
  db: ReportDb,
  orgId: string,
  period: Period,
  /** Пояс фирмы: от него зависит, какие месяцы уже наступили (статус месяца). */
  tz: string,
  opts: AuditExportOpts = {},
): Promise<AuditExportData> {
  const head = await fuelHeadOf(orgId);
  // Находки, ПЕРЕСЕКАЮЩИЕСЯ с периодом — та же граница, что у экрана «Аудит» (решение 27):
  // правило «за день по карте» привязано к одному дню, периодные — к половине счёта.
  const findingsRes = await readAll<FindingRow>((from, to) =>
    db
      .from("fuel_audit_findings")
      .select(FINDING_COLUMNS)
      .eq("organization_id", head)
      .lte("period_from", period.to)
      .gte("period_to", period.from)
      .order("id")
      .range(from, to)
      .overrideTypes<FindingRow[], { merge: false }>(),
  );
  failed("findings", findingsRes.error);
  const findings = opts.keep ? findingsRes.data.filter(opts.keep) : findingsRes.data;

  const vehicleIds = [...new Set(findings.map((f) => f.vehicle_id).filter((id): id is string => Boolean(id)))];
  const cardIds = [...new Set(findings.map((f) => f.card_id).filter((id): id is string => Boolean(id)))];
  const txIds = [...new Set(findings.map((f) => f.transaction_id).filter((id): id is string => Boolean(id)))];

  const [vehicleRows, cardRows, txRows] = await Promise.all([
    vehicleIds.length
      ? db.from("vehicles").select("id, fleet_number, plate_number").eq("organization_id", orgId).in("id", vehicleIds)
      : Promise.resolve({ data: [] as (VehicleLabelRow & { id: string })[], error: null }),
    cardIds.length
      ? db.from("fuel_cards").select("id, card_number, label").eq("organization_id", orgId).in("id", cardIds)
      : Promise.resolve({ data: [] as (CardLabelRow & { id: string })[], error: null }),
    // Заправки — по идентификаторам находок, а не по периоду: находка «две подряд»
    // ссылается на строку, которая может лежать на границе периода, и по периоду
    // водитель у неё оказался бы пустым без всякой причины.
    Promise.all(
      chunks(txIds).map((part) =>
        db
          .from("fuel_transactions")
          .select("id, employee_id, occurred_local")
          .eq("organization_id", head)
          .in("id", part)
          .limit(part.length),
      ),
    ),
  ]);
  failed("vehicles", vehicleRows.error);
  failed("cards", cardRows.error);

  const driverByTx = new Map<string, string>();
  const localByTx = new Map<string, string>();
  for (const page of txRows as { data: { id: string; employee_id: string | null; occurred_local: string }[] | null; error: { message: string } | null }[]) {
    failed("transactions", page.error);
    for (const row of page.data ?? []) {
      if (row.employee_id) driverByTx.set(row.id, row.employee_id);
      localByTx.set(row.id, row.occurred_local);
    }
  }

  // Месяц находки — по времени её заправки (находка периода — по period_from), спек § 3.1.
  const monthByFinding = new Map<string, MonthKey>();
  for (const f of findings) {
    const m = findingMonth(f, f.transaction_id ? (localByTx.get(f.transaction_id) ?? null) : null);
    if (m) monthByFinding.set(f.id, m);
  }
  // Читаем после гарда выгрузки (`beginReportExport` в роуте): загрузчик месяцев — служебным ключом.
  const monthViews = await loadMonthViews(orgId, tz, [...new Set(monthByFinding.values())]);
  const monthClosed = closedMonthColumns(monthViews, opts.closerNames !== false);

  const driverByFinding = new Map<string, string>();
  for (const f of findings) {
    const employeeId = f.transaction_id ? driverByTx.get(f.transaction_id) : undefined;
    if (employeeId) driverByFinding.set(f.id, employeeId);
  }

  const employeeIds = [...new Set(driverByFinding.values())];
  const employeesRes = employeeIds.length
    ? await db.from("employees").select("id, full_name, archive_reason").eq("organization_id", orgId).in("id", employeeIds)
    : { data: [] as PersonRow[], error: null };
  failed("employees", employeesRes.error);

  const vehicles = new Map(
    ((vehicleRows.data ?? []) as (VehicleLabelRow & { id: string })[]).map((v) => [
      v.id,
      { fleet_number: v.fleet_number, plate_number: v.plate_number },
    ]),
  );
  const cards = new Map(
    ((cardRows.data ?? []) as (CardLabelRow & { id: string })[]).map((c) => [
      c.id,
      { card_number: c.card_number, label: c.label },
    ]),
  );
  const people = (employeesRes.data ?? []) as PersonRow[];

  // Машина, карта и водитель из ДРУГОЙ локации компании: находки общие на фирму (230), а
  // привязка ведёт в депо. Фильтр по организации выше их отрезал — дочитываем функцией
  // компании (она пускает и сервисный ключ выгрузки, и сессию с правом «Топливо») только
  // то, чего не хватило, и только uuid, на которые ссылаются находки и заправки фирмы.
  const known = new Set(people.map((p) => p.id));
  const rest = await companyLabels(db, orgId, {
    vehicles: vehicleIds.filter((id) => !vehicles.has(id)),
    cards: cardIds.filter((id) => !cards.has(id)),
    employees: employeeIds.filter((id) => !known.has(id)),
  });
  for (const [id, v] of rest.vehicles) vehicles.set(id, { fleet_number: v.fleet_number, plate_number: v.plate_number });
  for (const [id, c] of rest.cards) cards.set(id, { card_number: c.card_number, label: c.label });
  for (const e of rest.employees.values()) people.push({ id: e.id, full_name: e.full_name, archive_reason: e.archive_reason });

  return { findings, vehicles, cards, people, driverByFinding, monthByFinding, monthClosed };
}
