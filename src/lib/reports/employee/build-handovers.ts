// Раздел «Машины, карты и передачи»: три таблицы одной темы — что человеку выдавали и
// что он сдавал. Зеркало раздела «Водители и передачи» досье машины, вид со стороны человека.
//
// Закрепление — СОСТОЯНИЕ (пересекает период), передача и выдача карты — СОБЫТИЕ (внутри).
// Даты не выдумываются: у закрепления, заведённого до записи истории, вместо даты стоит
// «начало не записано» — ровно как в досье машины.
//
// Имя второй стороны передачи — только с галочкой имён (ctx.people): человек, сдавший
// машину этому водителю, в ЕГО личное дело по имени не обязан попадать.
import type { ReportBlock, ReportSection } from "@/lib/reports/document";
import { HANDOVER_REASON_KEY } from "@/lib/reports/labels";
import { eventInPeriod, stateIntersects } from "@/lib/reports/period";
import { actKmCell } from "@/lib/reports/vehicle/context";
import { emptyBlock, emptyReason, sectionShell, type BuildContext } from "./context";
import { CARD_ACTION_KEY } from "./labels";
import type { AssignmentRow, CardHandoverRow, EmployeeDossierData, HandoverRow } from "./data";
import type { EmployeeDossierParams } from "./params";
import { cardLabel, vehicleLabel } from "./vehicle-label";

export function assignmentsInPeriod(data: EmployeeDossierData, params: EmployeeDossierParams, ctx: BuildContext): AssignmentRow[] {
  return data.assignments
    .filter((a) => stateIntersects(a.start_known ? ctx.day(a.assigned_at) : null, ctx.day(a.released_at), params.period))
    .sort((a, b) => Date.parse(a.assigned_at) - Date.parse(b.assigned_at));
}

export function handoversInPeriod(data: EmployeeDossierData, params: EmployeeDossierParams, ctx: BuildContext): HandoverRow[] {
  return data.handovers
    .filter((h) => h.submitted_at !== null && eventInPeriod(ctx.day(h.submitted_at), params.period))
    .sort((a, b) => Date.parse(a.submitted_at!) - Date.parse(b.submitted_at!));
}

export function cardHandoversInPeriod(data: EmployeeDossierData, params: EmployeeDossierParams): CardHandoverRow[] {
  return data.cardHandovers
    .filter((h) => eventInPeriod(h.occurred_on, params.period))
    .sort((a, b) => a.occurred_on.localeCompare(b.occurred_on));
}

export function buildHandovers(data: EmployeeDossierData, params: EmployeeDossierParams, ctx: BuildContext): ReportSection {
  const section = sectionShell("handovers", ctx);
  const assignments = assignmentsInPeriod(data, params, ctx);
  const handovers = handoversInPeriod(data, params, ctx);
  const cards = cardHandoversInPeriod(data, params);
  const assignReason = emptyReason(data.assignments.length, assignments.length);
  const handoverReason = emptyReason(data.handovers.filter((h) => h.submitted_at).length, handovers.length);
  const cardReason = emptyReason(data.cardHandovers.length, cards.length);

  // Ни закреплений, ни передач, ни карт за всё время — один честный текст на весь раздел.
  if (assignReason === "not_recorded" && handoverReason === "not_recorded" && cardReason === "not_recorded") {
    section.blocks = [emptyBlock(ctx, "not_recorded")];
    return section;
  }

  const blocks: ReportBlock[] = [];
  blocks.push(
    assignReason
      ? emptyBlock(ctx, assignReason, ctx.tr("rptPartAssignments"))
      : {
          kind: "table",
          title: ctx.tr("rptTableAssignments"),
          columns: ["vehicle", "rptColFrom", "rptColTo"].map((k) => ctx.tr(k)),
          rows: assignments.map((a) => [
            vehicleLabel(data, a.vehicle_id),
            a.start_known ? ctx.date(a.assigned_at) : ctx.tr("rptStartNotRecorded"),
            a.released_at ? (a.end_known ? ctx.date(a.released_at) : ctx.tr("rptEndNotRecorded")) : ctx.tr("ongoing"),
          ]),
        },
  );
  blocks.push(
    handoverReason
      ? emptyBlock(ctx, handoverReason, ctx.tr("rptPartHandovers"))
      : {
          kind: "table",
          title: ctx.tr("rptTableHandovers"),
          columns: ["rptColDate", "vehicle", "rptColFrom", "rptColTo", "rptColOdometer", "rptColReason"].map((k) => ctx.tr(k)),
          numeric: [false, false, false, false, true, false],
          rows: handovers.map((h) => {
            const reason = ctx.tr(HANDOVER_REASON_KEY[h.reason] ?? "replaceReasonOther");
            const who = (id: string | null) => (id ? ctx.people.name(id) : ctx.tr("replaceReturnToBase"));
            return [
              ctx.date(h.submitted_at),
              vehicleLabel(data, h.vehicle_id),
              who(h.from_employee_id),
              who(h.to_employee_id),
              actKmCell(ctx, h.odometer_km, h.odometer_fix),
              h.reason_note ? `${reason} — ${h.reason_note}` : reason,
            ];
          }),
        },
  );
  blocks.push(
    cardReason
      ? emptyBlock(ctx, cardReason, ctx.tr("rptTableCardHandovers"))
      : {
          kind: "table",
          title: ctx.tr("rptTableCardHandovers"),
          columns: ["rptColDate", "rptColCard", "rptColAction", "rptColNote"].map((k) => ctx.tr(k)),
          rows: cards.map((h) => [
            ctx.date(h.occurred_on),
            cardLabel(data, h.card_id),
            ctx.tr(CARD_ACTION_KEY[h.action] ?? "rptEvCardIssued"),
            h.note || "—",
          ]),
        },
  );
  section.blocks = blocks;
  return section;
}
