// Сводка досье (спек § 6.2): плитки за период и факты на конец периода (иначе — на
// сегодня). Пустое и ноль — «не внесён», а не «0 км»; суммы ремонтов и расход —
// только при отмеченных внутренних разделах.
import type { KeyValue, ReportDocument, Tile } from "@/lib/reports/document";
import { VEHICLE_STATUS_KEY } from "@/lib/reports/labels";
import { asOfDate, eventInPeriod } from "@/lib/reports/period";
import { kmText, type BuildContext } from "./context";
import { assignmentsInPeriod, currentDriverWithoutAssignment, handoversInPeriod } from "./build-drivers";
import { inspectionsInPeriod } from "./build-damage";
import type { FuelRow, VehicleDossierData } from "./data";
import type { DossierParams } from "./params";

/** Средний расход за период на 100 км; литры месяца — на путь от итога прошлого месяца. */
export function consumptionPer100(data: VehicleDossierData, params: DossierParams): number | null {
  const rows = new Map<string, FuelRow>();
  if (data.fuelBefore) rows.set(data.fuelBefore.period_month, data.fuelBefore);
  for (const r of data.fuel) rows.set(r.period_month, r);
  let prevOdo: number | null = null;
  let km = 0;
  let liters = 0;
  for (const r of [...rows.values()].sort((a, b) => a.period_month.localeCompare(b.period_month))) {
    if (eventInPeriod(r.period_month, params.period) && r.odometer !== null && prevOdo !== null && r.odometer > prevOdo) {
      km += r.odometer - prevOdo;
      liters += r.liters;
    }
    if (r.odometer !== null) prevOdo = r.odometer;
  }
  return km > 0 ? (liters * 100) / km : null;
}

export function buildSummary(data: VehicleDossierData, params: DossierParams, ctx: BuildContext): ReportDocument["summary"] {
  const p = params.period;
  const asOf = asOfDate(p, ctx.today);
  const nr = ctx.tr("rptNotRecorded");
  const upTo = (iso: string | null) => {
    const d = ctx.day(iso);
    return d !== null && d <= asOf;
  };
  const count = (all: number, n: number) => (all === 0 ? nr : ctx.number(n));
  const v = data.vehicle;
  const tiles: Tile[] = [];

  // Водители за период.
  const virtualId = currentDriverWithoutAssignment(data, params, ctx);
  const driverIds = new Set(assignmentsInPeriod(data, params, ctx).map((a) => a.employee_id));
  if (virtualId) driverIds.add(virtualId);
  tiles.push({ label: ctx.tr("rptTileDrivers"), value: count(data.assignments.length + (virtualId ? 1 : 0), driverIds.size) });

  // Осмотры повреждений с разбивкой вины. Осмотр без завершения — «не установлена».
  const inspections = inspectionsInPeriod(data, params, ctx);
  const split = { ours: 0, third: 0, unknown: 0 };
  for (const i of inspections) {
    const fault = data.completions.find((c) => c.inspection_id === i.id)?.fault ?? "unknown";
    if (fault === "ours") split.ours++;
    else if (fault === "third_party") split.third++;
    else split.unknown++;
  }
  const damageTile: Tile = { label: ctx.tr("rptTileDamage"), value: count(data.inspections.filter((i) => i.status !== "draft").length, inspections.length) };
  if (inspections.length) damageTile.note = ctx.tr("rptFaultSplit", split);
  tiles.push(damageTile);

  // Пробег на конец периода и пройдено за период.
  const readings = [...data.odometer].sort((a, b) => Date.parse(a.recorded_at) - Date.parse(b.recorded_at));
  const end = readings.filter((r) => upTo(r.recorded_at)).at(-1) ?? null;
  const endKm = p.to === null && v.current_odometer > 0 ? v.current_odometer : end?.odometer ?? null;
  const odoTile: Tile = { label: ctx.tr("rptTileOdometer"), value: kmText(ctx, endKm) };
  const inPeriod = readings.filter((r) => eventInPeriod(ctx.day(r.recorded_at), p));
  const start = (p.from ? readings.filter((r) => (ctx.day(r.recorded_at) ?? "") < p.from!).at(-1) : undefined) ?? inPeriod[0];
  const last = inPeriod.at(-1);
  if (start && last && start !== last && last.odometer > start.odometer) {
    odoTile.note = ctx.tr("rptDrivenInPeriod", { km: kmText(ctx, last.odometer - start.odometer) });
  }
  tiles.push(odoTile);

  tiles.push({ label: ctx.tr("rptTileHandovers"), value: count(data.handovers.filter((h) => h.submitted_at).length, handoversInPeriod(data, params, ctx).length) });

  if (params.sections.includes("repairs")) {
    const repairs = data.repairs.filter((r) => eventInPeriod(r.occurred_on, p));
    const ids = new Set(repairs.map((r) => r.id));
    const sum = repairs.reduce((s, r) => s + r.labor_cost, 0) + data.repairParts.filter((x) => ids.has(x.repair_id)).reduce((s, x) => s + x.cost, 0);
    const tile: Tile = { label: ctx.tr("rptTileRepairs"), value: count(data.repairs.length, repairs.length) };
    if (repairs.length) tile.note = ctx.money(sum);
    tiles.push(tile);
  }
  if (params.sections.includes("fuel")) {
    const avg = consumptionPer100(data, params);
    const unit = ctx.tr(v.fuel_type === "electric" ? "fuelKwh" : "fuelLitersUnit");
    tiles.push({ label: ctx.tr("rptTileConsumption"), value: avg === null ? nr : `${ctx.number(avg, 1)} ${unit}` });
  }

  // Факты на asOf.
  const facts: KeyValue[] = [
    { label: ctx.tr("vin"), value: v.vin || nr },
    { label: ctx.tr("year"), value: v.year ? String(v.year) : nr },
    { label: ctx.tr("locCurrent"), value: locationAt(data, ctx, asOf) ?? nr },
    { label: ctx.tr("status"), value: statusAt(data, ctx, asOf) },
    { label: ctx.tr("driver"), value: driverAt(data, params, ctx, asOf) ?? nr },
    { label: ctx.tr("huUntil"), value: huUntil(data, asOf, ctx) ?? nr },
    { label: ctx.tr("vdocRegistration"), value: registration(data, asOf, ctx) ?? nr },
  ];

  return { tiles, facts, factsAsOf: ctx.tr("rptFactsAsOf", { date: ctx.date(asOf) }) };
}

/** Локация на день: после последнего переезда до asOf — его «куда», иначе «откуда» первого после. */
function locationAt(data: VehicleDossierData, ctx: BuildContext, asOf: string): string | null {
  const moves = [...data.moves].sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
  const before = moves.filter((m) => (ctx.day(m.created_at) ?? "") <= asOf).at(-1);
  const after = moves.find((m) => (ctx.day(m.created_at) ?? "") > asOf);
  const orgId = before ? before.to : after ? after.from : data.vehicle.organization_id;
  return orgId ? data.locationNames.get(orgId) ?? null : null;
}

function statusAt(data: VehicleDossierData, ctx: BuildContext, asOf: string): string {
  const v = data.vehicle;
  const archivedDay = v.is_archived ? ctx.day(v.archived_at) : null;
  if (archivedDay && archivedDay <= asOf) return ctx.tr("rptArchivedOn", { date: ctx.date(v.archived_at) });
  const events = [...data.statusEvents].sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
  const before = events.filter((e) => (ctx.day(e.created_at) ?? "") <= asOf).at(-1);
  const after = events.find((e) => (ctx.day(e.created_at) ?? "") > asOf);
  const status = before ? before.new_status : after?.previous_status ?? v.status;
  const key = VEHICLE_STATUS_KEY[status];
  return key ? ctx.tr(key) : status;
}

function driverAt(data: VehicleDossierData, params: DossierParams, ctx: BuildContext, asOf: string): string | null {
  const a = [...data.assignments]
    .sort((x, y) => Date.parse(x.assigned_at) - Date.parse(y.assigned_at))
    .filter((x) => (ctx.day(x.assigned_at) ?? "") <= asOf && (x.released_at === null || (ctx.day(x.released_at) ?? "") >= asOf))
    .at(-1);
  if (a) return ctx.people.name(a.employee_id);
  const virtualId = currentDriverWithoutAssignment(data, params, ctx);
  return virtualId ? ctx.people.name(virtualId) : null;
}

function huUntil(data: VehicleDossierData, asOf: string, ctx: BuildContext): string | null {
  const expiries = data.documents
    .filter((d) => d.doc_type === "tuv_hu" && d.expires_on && (d.issued_on === null || d.issued_on <= asOf))
    .map((d) => d.expires_on!)
    .sort();
  return expiries.length ? ctx.date(expiries.at(-1)!) : null;
}

/** Zulassung: номер и дата последнего документа, выданного до asOf. */
function registration(data: VehicleDossierData, asOf: string, ctx: BuildContext): string | null {
  const doc = data.documents
    .filter((d) => d.doc_type === "registration" && (d.issued_on === null || d.issued_on <= asOf))
    .sort((a, b) => (a.issued_on ?? "").localeCompare(b.issued_on ?? ""))
    .at(-1);
  if (!doc) return null;
  const parts = [doc.number, doc.issued_on ? ctx.date(doc.issued_on) : null].filter(Boolean);
  return parts.length ? parts.join(" · ") : null;
}
