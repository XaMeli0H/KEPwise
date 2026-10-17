// Раздел «Статусы и переезды» (спек § 6.2): смены статуса и переезды между
// локациями одним списком по времени. Строки общие с хронологией — без второго правила.
import type { ReportSection } from "@/lib/reports/document";
import { VEHICLE_STATUS_KEY } from "@/lib/reports/labels";
import { transferEventText } from "@/lib/linked/logic";
import { eventInPeriod } from "@/lib/reports/period";
import { emptyBlock, emptyReason, sectionShell, type BuildContext } from "./context";
import type { VehicleDossierData } from "./data";
import type { DossierParams } from "./params";

// Причина события — те же ключи, что у истории машины (src/lib/fleet/history.ts).
const EVENT_KEY: Record<string, string> = {
  breakdown: "reasonBreakdown",
  accident: "reasonAccident",
  scheduled: "reasonScheduled",
  // Причины ремонта 263 — событие статуса несёт причину ремонта как есть.
  maintenance: "repairCauseMaintenance",
  wear: "repairCauseWear",
  archived: "rptEvArchived",
  restored: "rptEvRestored",
};

export type StatusLine = { at: string; day: string | null; kind: string; text: string };

const statusText = (ctx: BuildContext, s: string) => (VEHICLE_STATUS_KEY[s] ? ctx.tr(VEHICLE_STATUS_KEY[s]) : s);

/** Все смены статуса и переезды машины за всё время, по возрастанию. */
export function statusLines(data: VehicleDossierData, ctx: BuildContext): StatusLine[] {
  const place = (org: string | null) => (org ? data.locationNames.get(org) ?? "—" : "—");
  const lines: StatusLine[] = [
    ...data.statusEvents.map((e) => ({
      at: e.created_at,
      day: ctx.day(e.created_at),
      // Передача в связанную фирму (237) — с названием другой фирмы из comment.
      kind:
        transferEventText(e.event_type, e.comment, (k, p) => ctx.tr(k, p)) ??
        ctx.tr(EVENT_KEY[e.event_type] ?? "rptEvStatus"),
      text: e.previous_status ? `${statusText(ctx, e.previous_status)} → ${statusText(ctx, e.new_status)}` : statusText(ctx, e.new_status),
    })),
    ...data.moves.map((m) => ({ at: m.created_at, day: ctx.day(m.created_at), kind: ctx.tr("rptEvMove"), text: `${place(m.from)} → ${place(m.to)}` })),
  ];
  return lines.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}

export function buildStatuses(data: VehicleDossierData, params: DossierParams, ctx: BuildContext): ReportSection {
  const section = sectionShell("statuses", ctx);
  const all = statusLines(data, ctx);
  const lines = all.filter((l) => eventInPeriod(l.day, params.period));
  const reason = emptyReason(all.length, lines.length);
  if (reason) {
    section.blocks = [emptyBlock(ctx, reason)];
    return section;
  }
  section.blocks = [{
    kind: "table",
    columns: ["rptColDate", "rptColEvent", "rptColChange"].map((k) => ctx.tr(k)),
    rows: lines.map((l) => [ctx.date(l.at), l.kind, l.text]),
  }];
  return section;
}
