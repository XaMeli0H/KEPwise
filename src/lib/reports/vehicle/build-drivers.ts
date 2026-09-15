// Раздел «Водители и передачи» (спек § 6.3). Главный источник — закрепления, акты
// передач дополняют. Имена — только через ctx.people: правило имён и ст. 17 там.
import type { ReportBlock, ReportSection } from "@/lib/reports/document";
import { HANDOVER_REASON_KEY } from "@/lib/reports/labels";
import { eventInPeriod, stateIntersects } from "@/lib/reports/period";
import { emptyBlock, emptyReason, kmText, sectionShell, type BuildContext } from "./context";
import type { AssignmentRow, VehicleDossierData } from "./data";
import type { DossierParams } from "./params";

/**
 * Текущий водитель машины без открытого закрепления (старые данные до § 6.5):
 * печатается «закреплён, начало не записано». Только если период доходит до сегодня.
 */
export function currentDriverWithoutAssignment(data: VehicleDossierData, params: DossierParams, ctx: BuildContext): string | null {
  const id = data.vehicle.assigned_employee_id;
  if (!id) return null;
  if (params.period.to !== null && params.period.to < ctx.today) return null;
  const open = data.assignments.some((a) => a.employee_id === id && a.released_at === null);
  return open ? null : id;
}

export function assignmentsInPeriod(data: VehicleDossierData, params: DossierParams, ctx: BuildContext): AssignmentRow[] {
  return data.assignments
    .filter((a) => stateIntersects(ctx.day(a.assigned_at), ctx.day(a.released_at), params.period))
    .sort((a, b) => Date.parse(a.assigned_at) - Date.parse(b.assigned_at));
}

export function handoversInPeriod(data: VehicleDossierData, params: DossierParams, ctx: BuildContext) {
  return data.handovers
    .filter((h) => h.submitted_at !== null && eventInPeriod(ctx.day(h.submitted_at), params.period))
    .sort((a, b) => Date.parse(a.submitted_at!) - Date.parse(b.submitted_at!));
}

const bounds = (a: AssignmentRow) => [Date.parse(a.assigned_at), a.released_at ? Date.parse(a.released_at) : Infinity] as const;

export function buildDrivers(data: VehicleDossierData, params: DossierParams, ctx: BuildContext): ReportSection {
  const section = sectionShell("drivers", ctx);
  const rows = assignmentsInPeriod(data, params, ctx);
  const virtualId = currentDriverWithoutAssignment(data, params, ctx);

  // Пересечение — строго: снятие и новое закрепление в ту же минуту — смена, а не наложение.
  const overlaps = rows.map((a, i) => {
    const [as, ae] = bounds(a);
    return rows.some((b, j) => {
      if (i === j) return false;
      const [bs, be] = bounds(b);
      return as < be && bs < ae;
    });
  });
  const assignmentRows: string[][] = rows.map((a, i) => [
    ctx.people.name(a.employee_id),
    a.start_known ? ctx.date(a.assigned_at) : ctx.tr("rptStartNotRecorded"),
    a.released_at ? ctx.date(a.released_at) : ctx.tr("ongoing"),
    overlaps[i] ? ctx.tr("rptOverlap") : "",
  ]);
  if (virtualId) assignmentRows.push([ctx.people.name(virtualId), ctx.tr("rptStartNotRecorded"), ctx.tr("ongoing"), ""]);
  const assignReason = emptyReason(data.assignments.length + (virtualId ? 1 : 0), assignmentRows.length);

  const submitted = data.handovers.filter((h) => h.submitted_at !== null);
  const handovers = handoversInPeriod(data, params, ctx);
  const handoverReason = emptyReason(submitted.length, handovers.length);

  // Ни закреплений, ни передач за всё время — один честный текст на весь раздел.
  if (assignReason === "not_recorded" && handoverReason === "not_recorded") {
    section.blocks = [emptyBlock(ctx, "not_recorded")];
    return section;
  }

  const blocks: ReportBlock[] = [];
  blocks.push(
    assignReason
      ? emptyBlock(ctx, assignReason, ctx.tr("rptPartAssignments"))
      : { kind: "table", columns: ["rptColDriver", "rptColFrom", "rptColTo", "rptColNote"].map((k) => ctx.tr(k)), rows: assignmentRows },
  );
  if (handoverReason) {
    blocks.push(emptyBlock(ctx, handoverReason, ctx.tr("rptPartHandovers")));
  } else {
    const hash = new Map(data.handoverHashes.map((h) => [h.handover_id, h.report_html_sha256]));
    blocks.push({
      kind: "table",
      columns: ["rptColDate", "rptColFrom", "rptColTo", "rptColOdometer", "rptColReason", "rptColFuel", "rptColHash"].map((k) => ctx.tr(k)),
      rows: handovers.map((h) => {
        const reason = ctx.tr(HANDOVER_REASON_KEY[h.reason] ?? "replaceReasonOther");
        return [
          ctx.date(h.submitted_at),
          ctx.people.name(h.from_employee_id),
          ctx.people.name(h.to_employee_id),
          kmText(ctx, h.odometer_km),
          h.reason_note ? `${reason} — ${h.reason_note}` : reason,
          h.fuel_percent === null ? "—" : `${ctx.number(h.fuel_percent)} %`,
          hash.get(h.id) ?? "—",
        ];
      }),
    });
  }
  section.blocks = blocks;
  return section;
}
