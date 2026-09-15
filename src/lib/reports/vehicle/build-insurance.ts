// Раздел «Страховки» (спек § 6.3). Полис машины — всегда (по пересечению с
// периодом). Полис парка — отдельным блоком, только если он действовал в период
// И принадлежит локации, где машина числилась в это время: после переезда полис
// старой локации её больше не покрывает. Полисы компании сборщик не загружает.
// Суммы полиса — деньги; досье печатает деньги только в «Ремонтах», поэтому их нет.
import { displayStatus } from "@/lib/insurance/coverage";
import type { ReportBlock, ReportSection } from "@/lib/reports/document";
import { insuranceKindKey } from "@/lib/reports/labels";
import { asOfDate, stateIntersects, type ReportPeriod } from "@/lib/reports/period";
import { emptyBlock, emptyReason, sectionShell, type BuildContext } from "./context";
import type { PolicyRow, VehicleDossierData } from "./data";
import type { DossierParams } from "./params";

/** Где машина числилась: org на отрезке дней [from, to], null — без границы. */
export type LocationSpan = { org: string | null; from: string | null; to: string | null };

/**
 * Отрезки по журналу переездов. До первого переезда — его «откуда», после
 * каждого — «куда»; день переезда входит в оба отрезка (машина была в обеих).
 * Правило то же, что у локации в фактах сводки.
 */
export function locationSpans(data: VehicleDossierData, ctx: BuildContext): LocationSpan[] {
  const moves = [...data.moves].sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
  if (moves.length === 0) return [{ org: data.vehicle.organization_id, from: null, to: null }];
  const spans: LocationSpan[] = [{ org: moves[0].from, from: null, to: ctx.day(moves[0].created_at) }];
  moves.forEach((m, i) => {
    const next = moves[i + 1];
    const isLast = !next;
    spans.push({ org: isLast ? m.to ?? data.vehicle.organization_id : m.to, from: ctx.day(m.created_at), to: next ? ctx.day(next.created_at) : null });
  });
  return spans;
}

/** Пересечение нескольких интервалов дней; null — пусто. */
function intersect(...ranges: [string | null, string | null][]): [string | null, string | null] | null {
  let from: string | null = null;
  let to: string | null = null;
  for (const [f, t] of ranges) {
    if (f !== null && (from === null || f > from)) from = f;
    if (t !== null && (to === null || t < to)) to = t;
  }
  return from !== null && to !== null && from > to ? null : [from, to];
}

/** Полис парка покрывал машину в какой-то день периода. */
export function fleetPolicyApplies(policy: PolicyRow, spans: LocationSpan[], period: ReportPeriod): boolean {
  return spans.some((s) => {
    if (s.org !== policy.organization_id) return false;
    const r = intersect([policy.starts_on, policy.expires_on], [s.from, s.to]);
    return r !== null && stateIntersects(r[0], r[1], period);
  });
}

/** Полис парка покрывал машину в этот день (для событий хронологии). */
export function fleetPolicyCoversDay(policy: PolicyRow, spans: LocationSpan[], day: string): boolean {
  return fleetPolicyApplies(policy, spans, { from: day, to: day });
}

export const isVehiclePolicy = (p: PolicyRow, vehicleId: string) => p.scope === "vehicle" && p.vehicle_id === vehicleId;

const STATUS_KEY = { active: "insStatusActive", cancelled: "insStatusCancelled", expired: "insStatusExpired" } as const;

export function buildInsurance(data: VehicleDossierData, params: DossierParams, ctx: BuildContext): ReportSection {
  const section = sectionShell("insurance", ctx);
  const p = params.period;
  const spans = locationSpans(data, ctx);
  const byStart = (a: PolicyRow, b: PolicyRow) => (a.starts_on ?? "").localeCompare(b.starts_on ?? "") || a.id.localeCompare(b.id);
  const vehicleAll = data.policies.filter((x) => isVehiclePolicy(x, data.vehicle.id));
  // «Не внесено» против «за период нет»: полисы парка тех локаций, где машина бывала.
  const fleetAll = data.policies.filter((x) => x.scope === "fleet" && spans.some((s) => s.org === x.organization_id));
  const vehicle = vehicleAll.filter((x) => stateIntersects(x.starts_on, x.expires_on, p)).sort(byStart);
  const fleet = fleetAll.filter((x) => fleetPolicyApplies(x, spans, p)).sort(byStart);
  const reason = emptyReason(vehicleAll.length + fleetAll.length, vehicle.length + fleet.length);
  if (reason) {
    section.blocks = [emptyBlock(ctx, reason)];
    return section;
  }
  const asOf = asOfDate(p, ctx.today);
  const columns = ["rptColKind", "insurer", "rptColNumber", "rptColFrom", "rptColTo", "rptColStatus"].map((k) => ctx.tr(k));
  // Расторжение и ручное «истёк» хранятся без даты — это сегодняшнее поле. Для
  // прошлого периода оно не говорит, каким полис был тогда: помечаем «на сегодня».
  const statusText = (x: PolicyRow) => {
    const label = ctx.tr(STATUS_KEY[displayStatus(x, asOf)]);
    return x.status !== "active" && asOf < ctx.today ? `${label} (${ctx.tr("rptAsOfToday")})` : label;
  };
  const row = (x: PolicyRow) => [
    ctx.tr(insuranceKindKey(x.kind)),
    x.insurer || "—",
    x.policy_number || "—",
    ctx.date(x.starts_on),
    ctx.date(x.expires_on),
    statusText(x),
  ];
  const blocks: ReportBlock[] = [];
  if (vehicle.length) blocks.push({ kind: "table", title: ctx.tr("rptVehiclePolicy"), columns, rows: vehicle.map(row) });
  if (fleet.length) blocks.push({ kind: "table", title: ctx.tr("rptFleetPolicy"), columns, rows: fleet.map(row) });
  section.blocks = blocks;
  return section;
}
