// Разделы «ДТП» и «Штрафы» досье машины (решение владельца 28.09).
//
// Раздел заполняется только при праве «ДТП и штрафы» в локации машины. Без права —
// не ошибка и не «0»: вместо строк пометка «нет права» (ноль у машины с тремя ДТП
// был бы ложью, а отказ всей выгрузки — наказанием за чужой раздел). Строк без
// права сборщик не читает вовсе (collect-server.ts).
//
// Второй стороны ДТП здесь нет намеренно, как и в досье сотрудника: имя, адрес и
// страховщик чужой машины — дело о страховом случае (карточка ДТП, Unfallbericht),
// а досье машины уходит покупателю, лизингу и страховой.
//
// Оба — СОБЫТИЯ: в период попадают по времени происшествия / нарушения, в поясе компании.
// Статус не хранится в базе — одно правило на продукт (accidentStatus, fineStatus);
// аннулированное остаётся в таблице, но вне счёта и суммы.
import { accidentStatus } from "@/lib/incidents/accident-status";
import { ACCIDENT_FAULT_KEY, ACCIDENT_STATUS_KEY } from "@/lib/incidents/accident-labels";
import { fineStatus } from "@/lib/incidents/fine-status";
import { FINE_KIND_KEY, FINE_STATUS_KEY } from "@/lib/incidents/fine-labels";
import type { AccidentFault } from "@/types/database";
import type { ReportBlock, ReportSection } from "@/lib/reports/document";
import { asOfDate, eventInPeriod } from "@/lib/reports/period";
import { emptyBlock, emptyReason, numCell, sectionShell, type BuildContext } from "./context";
import type { VehicleAccidentRow, VehicleDossierData, VehicleFineRow } from "./data";
import type { DossierParams } from "./params";

/** Пометка вместо строк, когда права «ДТП и штрафы» в локации машины нет. */
function noRight(section: ReportSection, ctx: BuildContext): ReportSection {
  section.blocks = [{ kind: "note", text: ctx.tr("rptNoIncidentsRight") }];
  return section;
}

function inPeriod<T extends { occurred_at: string }>(rows: T[], params: DossierParams, ctx: BuildContext): T[] {
  return rows
    .filter((r) => eventInPeriod(ctx.day(r.occurred_at), params.period))
    .sort((a, b) => Date.parse(a.occurred_at) - Date.parse(b.occurred_at));
}

/** Отметка «ошибочно» по умолчанию — как есть сегодня. */
const voidedNow = (r: { voided_at: string | null }) => Boolean(r.voided_at);

/**
 * Аннулирован ли к концу периода (T6, /qa 28.09): счёт и сумма периода — на его
 * конец, а не на сегодня. Штраф, признанный ошибочным уже после периода, в том
 * периоде ещё числился — досье за прошлый квартал не должно меняться задним числом.
 */
export function voidedAsOf(asOf: string, day: (iso: string | null) => string | null) {
  return (r: { voided_at: string | null }): boolean => {
    if (!r.voided_at) return false;
    const on = day(r.voided_at);
    // День не разобрался — считаем аннулированным: лишний штраф в сумме хуже.
    return on === null || on <= asOf;
  };
}

/** ДТП за период, записанные на нашу вину (аннулированные не считаются). */
export function vehicleOwnFaultCount(rows: VehicleAccidentRow[], isVoided: (r: VehicleAccidentRow) => boolean = voidedNow): number {
  return rows.filter((a) => !isVoided(a) && a.fault === "ours").length;
}

/** Сумма штрафов за период. Аннулированные и письма без суммы не складываются. */
export function vehicleFinesTotal(rows: VehicleFineRow[], isVoided: (r: VehicleFineRow) => boolean = voidedNow): number {
  return rows.reduce((s, f) => (isVoided(f) ? s : s + (f.amount ?? 0)), 0);
}

/**
 * Заголовок столбца статуса. Статус считается по сегодняшним датам (оплачен,
 * передан, аннулирован) — для периода, закончившегося раньше, он «на сегодня», и
 * это сказано прямо, как у полисов (T6).
 */
function statusColumn(params: DossierParams, ctx: BuildContext): string {
  const label = ctx.tr("rptColStatus");
  return asOfDate(params.period, ctx.today) < ctx.today ? `${label} (${ctx.tr("rptAsOfToday")})` : label;
}

export function buildAccidents(data: VehicleDossierData, params: DossierParams, ctx: BuildContext): ReportSection {
  const section = sectionShell("accidents", ctx);
  if (!data.incidentsAllowed) return noRight(section, ctx);
  const rows = inPeriod(data.accidents, params, ctx);
  const reason = emptyReason(data.accidents.length, rows.length);
  if (reason) {
    section.blocks = [emptyBlock(ctx, reason)];
    return section;
  }
  const isVoided = voidedAsOf(asOfDate(params.period, ctx.today), ctx.day);
  const blocks: ReportBlock[] = [{
    kind: "table",
    columns: [ctx.tr("rptColDate"), ctx.tr("rptColDriver"), ctx.tr("accFault"), statusColumn(params, ctx), ctx.tr("accReportedOn")],
    rows: rows.map((a) => [
      ctx.date(a.occurred_at),
      a.driver_id ? ctx.people.name(a.driver_id) : "—",
      ctx.tr(ACCIDENT_FAULT_KEY[a.fault as AccidentFault] ?? "accFaultUnknown"),
      ctx.tr(ACCIDENT_STATUS_KEY[accidentStatus(a)]),
      ctx.date(a.insurer_reported_on),
    ]),
  }];
  const own = vehicleOwnFaultCount(rows, isVoided);
  if (own > 0) blocks.push({ kind: "note", text: ctx.tr("rptAccOwnFault", { n: own }) });
  if (rows.some(isVoided)) blocks.push({ kind: "note", text: ctx.tr("rptVoidedOutOfTotals") });
  blocks.push({ kind: "note", text: ctx.tr("rptAccNoThirdPartyVehicle") });
  section.blocks = blocks;
  return section;
}

export function buildFines(data: VehicleDossierData, params: DossierParams, ctx: BuildContext): ReportSection {
  const section = sectionShell("fines", ctx);
  if (!data.incidentsAllowed) return noRight(section, ctx);
  const rows = inPeriod(data.fines, params, ctx);
  const reason = emptyReason(data.fines.length, rows.length);
  if (reason) {
    section.blocks = [emptyBlock(ctx, reason)];
    return section;
  }
  const money = (n: number | null) => numCell(n, n === null ? "—" : ctx.money(n), "money");
  const isVoided = voidedAsOf(asOfDate(params.period, ctx.today), ctx.day);
  const blocks: ReportBlock[] = [{
    kind: "table",
    columns: [
      ...["rptColDate", "fineKind", "rptColDriver", "rptColAmount", "fineAuthority", "fineCaseNumber"].map((k) => ctx.tr(k)),
      statusColumn(params, ctx),
    ],
    numeric: [false, false, false, true, false, false, false],
    rows: rows.map((f) => [
      ctx.date(f.occurred_at),
      ctx.tr(FINE_KIND_KEY[f.kind as keyof typeof FINE_KIND_KEY] ?? "fineKindOther"),
      // Нет привязанного сотрудника — имя из письма; «платит фирма» (driver_unresolved) именем не бывает.
      f.driver_id ? ctx.people.name(f.driver_id) : (!f.driver_unresolved && f.driver_name) || "—",
      money(isVoided(f) ? null : f.amount),
      f.authority || "—",
      f.case_number || "—",
      ctx.tr(FINE_STATUS_KEY[fineStatus(f)]),
    ]),
  }];
  const total = vehicleFinesTotal(rows, isVoided);
  if (total > 0) blocks.push({ kind: "note", text: ctx.tr("rptFinesTotal", { amount: ctx.money(total) }) });
  if (rows.some(isVoided)) blocks.push({ kind: "note", text: ctx.tr("rptVoidedOutOfTotals") });
  section.blocks = blocks;
  return section;
}
