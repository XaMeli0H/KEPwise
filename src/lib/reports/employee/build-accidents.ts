// Раздел «ДТП»: происшествия, где за рулём был этот человек.
//
// Раздел есть ТОЛЬКО при праве «ДТП и штрафы» (params.ts).
//
// Данных ВТОРОЙ стороны здесь нет намеренно: имя, адрес, страховщик и номер чужой
// машины — это дело о страховом случае, а не личное дело сотрудника. Они остаются в
// карточке ДТП и в Unfallbericht. Личное дело уходит самому человеку по ст. 15 DSGVO и
// в суд по трудовому спору — чужие персональные данные там не нужны никому.
//
// ДТП — СОБЫТИЕ: в период попадает по времени происшествия, в поясе компании.
import { accidentStatus } from "@/lib/incidents/accident-status";
import { ACCIDENT_FAULT_KEY, ACCIDENT_STATUS_KEY } from "@/lib/incidents/accident-labels";
import type { AccidentFault } from "@/types/database";
import type { ReportBlock, ReportSection } from "@/lib/reports/document";
import { eventInPeriod } from "@/lib/reports/period";
import { emptyBlock, emptyReason, sectionShell, type BuildContext } from "./context";
import type { AccidentRow, EmployeeDossierData } from "./data";
import type { EmployeeDossierParams } from "./params";
import { vehicleLabel } from "./vehicle-label";

export function accidentsInPeriod(data: EmployeeDossierData, params: EmployeeDossierParams, ctx: BuildContext): AccidentRow[] {
  return data.accidents
    .filter((a) => eventInPeriod(ctx.day(a.occurred_at), params.period))
    .sort((a, b) => Date.parse(a.occurred_at) - Date.parse(b.occurred_at));
}

/** Сколько ДТП за период записано на нашу вину — счёт, ради которого раздел и читают. */
export function ownFaultCount(rows: AccidentRow[]): number {
  return rows.filter((a) => !a.voided_at && a.fault === "ours").length;
}

export function buildAccidents(data: EmployeeDossierData, params: EmployeeDossierParams, ctx: BuildContext): ReportSection {
  const section = sectionShell("accidents", ctx);
  const rows = accidentsInPeriod(data, params, ctx);
  const reason = emptyReason(data.accidents.length, rows.length);
  if (reason) {
    section.blocks = [emptyBlock(ctx, reason)];
    return section;
  }
  const blocks: ReportBlock[] = [{
    kind: "table",
    columns: ["rptColDate", "vehicle", "accFault", "rptColStatus", "accReportedOn"].map((k) => ctx.tr(k)),
    rows: rows.map((a) => [
      ctx.date(a.occurred_at),
      vehicleLabel(data, a.vehicle_id),
      ctx.tr(ACCIDENT_FAULT_KEY[a.fault as AccidentFault] ?? "accFaultUnknown"),
      ctx.tr(ACCIDENT_STATUS_KEY[accidentStatus(a)]),
      ctx.date(a.insurer_reported_on),
    ]),
  }];
  if (rows.some((a) => a.voided_at)) blocks.push({ kind: "note", text: ctx.tr("rptVoidedOutOfTotals") });
  // Почему в разделе нет второй стороны — объясняем в самом документе, а не в переписке.
  blocks.push({ kind: "note", text: ctx.tr("rptAccNoThirdParty") });
  section.blocks = blocks;
  return section;
}
