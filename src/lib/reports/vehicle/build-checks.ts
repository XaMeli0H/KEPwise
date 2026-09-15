// Раздел «Проверки» (Fahrzeugkontrolle, спек § 6.2): событие по дате проверки.
import type { ReportSection } from "@/lib/reports/document";
import { eventInPeriod } from "@/lib/reports/period";
import { emptyBlock, emptyReason, kmCell, sectionShell, type BuildContext } from "./context";
import type { VehicleDossierData } from "./data";
import type { DossierParams } from "./params";

/** Оценка — по шкале из 10, как в истории машины (src/lib/fleet/history.ts). */
export const conditionText = (c: number | null) => (c === null ? "—" : `${c}/10`);

export function buildChecks(data: VehicleDossierData, params: DossierParams, ctx: BuildContext): ReportSection {
  const section = sectionShell("inspections", ctx);
  const checks = data.checks
    .filter((c) => eventInPeriod(c.inspected_on, params.period))
    .sort((a, b) => a.inspected_on.localeCompare(b.inspected_on));
  const reason = emptyReason(data.checks.length, checks.length);
  if (reason) {
    section.blocks = [emptyBlock(ctx, reason)];
    return section;
  }
  section.blocks = [{
    kind: "table",
    columns: ["rptColDate", "rptColOdometer", "rptColCondition", "rptColComment"].map((k) => ctx.tr(k)),
    rows: checks.map((c) => [ctx.date(c.inspected_on), kmCell(ctx, c.odometer), conditionText(c.condition), c.notes || "—"]),
    numeric: [false, true, false, false],
  }];
  return section;
}
