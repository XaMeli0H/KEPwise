// Сводка досье (спек § 6.2): плитки за период и факты на конец периода (иначе — на
// сегодня). Пустое и ноль — «не внесён», а не «0 км»; суммы ремонтов и расход —
// только при отмеченных внутренних разделах.
import { repairSums, round2 } from "./repair-sums";
import { vehicleStatusAt, type StatusEvent } from "@/lib/fleet/status-at";
import type { KeyValue, ReportDocument, Tile } from "@/lib/reports/document";
import { VEHICLE_STATUS_KEY } from "@/lib/reports/labels";
import { asOfDate, eventInPeriod } from "@/lib/reports/period";
import { kmText, type BuildContext } from "./context";
import { assignmentsInPeriod, currentDriverWithoutAssignment, handoversInPeriod } from "./build-drivers";
import { inspectionsInPeriod } from "./build-damage";
import type { VehicleDossierData } from "./data";
import { fuelConsumption } from "./fuel";
import type { DossierParams } from "./params";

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
  // Снимок передачи из связанной фирмы (237) — не осмотр: ни в числе, ни в разбивке
  // (его отметки показаны в разделе «Повреждения» с пометкой «перенесено»).
  const isAct = (i: { origin?: string }) => i.origin !== "transfer";
  const inspections = inspectionsInPeriod(data, params, ctx).filter(isAct);
  const split = { ours: 0, third: 0, unknown: 0 };
  for (const i of inspections) {
    const fault = data.completions.find((c) => c.inspection_id === i.id)?.fault ?? "unknown";
    if (fault === "ours") split.ours++;
    else if (fault === "third_party") split.third++;
    else split.unknown++;
  }
  const damageTile: Tile = { label: ctx.tr("rptTileDamage"), value: count(data.inspections.filter((i) => i.status !== "draft" && isAct(i)).length, inspections.length) };
  if (inspections.length) damageTile.note = ctx.tr("rptFaultSplit", split);
  // Своя вина — предупреждение: в PDF пометка плитки красным.
  if (split.ours > 0) damageTile.tone = "alert";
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
    // Те же суммы, что в разделе «Ремонты»: отменённые не считаются, запчасти без цены — мимо суммы.
    const sums = repairSums(repairs, data.repairParts);
    const tile: Tile = { label: ctx.tr("rptTileRepairs"), value: count(data.repairs.filter((r) => r.status !== "cancelled").length, sums.counted.length) };
    if (sums.counted.length) {
      const sum = ctx.money(round2(sums.labor + sums.parts));
      tile.note = sums.unknownPrice > 0 ? `${sum} · ${ctx.tr("repairTotalsUnknown", { n: sums.unknownPrice })}` : sum;
    }
    tiles.push(tile);
  }
  if (params.sections.includes("fuel")) {
    const avg = fuelConsumption(data.fuel, data.fuelBefore, p).per100;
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
  // Общая vehicleStatusAt (задача 4) сравнивает произвольные моменты, а отчёту нужна
  // точность до дня компании, не до минуты. День-нормализуем оба конца сравнения через
  // ctx.day (пояс уже учтён там) ДО вызова — так поведение отчёта не меняется ни на день:
  // сортируем по настоящему времени (сохраняя порядок событий внутри одного дня), затем
  // подменяем момент на его календарный день; asOf уже день сам по себе.
  const events: StatusEvent[] = [...data.statusEvents]
    .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at))
    .map((e) => ({ createdAt: ctx.day(e.created_at) ?? e.created_at, previousStatus: e.previous_status, newStatus: e.new_status }));
  const status = vehicleStatusAt(events, asOf, v.status);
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
