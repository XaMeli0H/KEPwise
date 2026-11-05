// Раздел «Digitaler Fahrzeugschein» (283): журнал оригинала и Kopie у водителей по возрастанию.
// Событие — точка во времени: в период попадает по дате. Отменённые остаются с пометкой.
import { dfzEventTitle } from "@/lib/fleet/dfz-history";
import type { ReportSection } from "@/lib/reports/document";
import { eventInPeriod } from "@/lib/reports/period";
import { emptyBlock, emptyReason, sectionShell, type BuildContext } from "./context";
import type { VehicleDossierData } from "./data";
import type { DossierParams } from "./params";

export function buildDfz(data: VehicleDossierData, params: DossierParams, ctx: BuildContext): ReportSection {
  const section = sectionShell("dfz", ctx);
  const rows = data.dfzEvents.filter((e) => eventInPeriod(e.occurred_on, params.period));
  const reason = emptyReason(data.dfzEvents.length, rows.length);
  if (reason) {
    section.blocks = [emptyBlock(ctx, reason)];
    return section;
  }
  section.blocks = [{
    kind: "table",
    columns: ["rptColDate", "rptColEvent", "rptColNote"].map((k) => ctx.tr(k)),
    rows: rows.map((e) => [
      ctx.date(e.occurred_on),
      // Имя держателя — через people: без галочки «Имена» это «Водитель N».
      dfzEventTitle(e.kind, e.employee_id ? ctx.people.name(e.employee_id) : "—", ctx.tr),
      [e.voided_at ? ctx.tr("empHistCardVoided") : "", e.note].filter(Boolean).join(" · ") || "—",
    ]),
  }];
  return section;
}
