// Раздел «Пробег» (спек § 6.3). В PDF телематика сводится к последнему показанию
// месяца (иначе ~1500 строк за пять лет), ручные и передачи — все; в Excel — все.
import type { ReportSection } from "@/lib/reports/document";
import { eventInPeriod } from "@/lib/reports/period";
import { sourceLabelKey } from "@/lib/fuel-audit/odometer-journal";
import { emptyBlock, emptyReason, kmCell, sectionShell, type BuildContext } from "./context";
import type { OdometerRow, VehicleDossierData } from "./data";
import type { DossierParams } from "./params";

export function buildOdometer(data: VehicleDossierData, params: DossierParams, ctx: BuildContext): ReportSection {
  const section = sectionShell("odometer", ctx);
  let rows = data.odometer
    .filter((r) => eventInPeriod(ctx.day(r.recorded_at), params.period))
    .sort((a, b) => Date.parse(a.recorded_at) - Date.parse(b.recorded_at));
  const reason = emptyReason(data.odometer.length, rows.length);
  if (reason) {
    section.blocks = [emptyBlock(ctx, reason)];
    return section;
  }
  if (params.format === "pdf") {
    // Месяц — по календарю компании: показание 31-го в 23:30 по Берлину — ещё этот месяц.
    const lastOfMonth = new Map<string, OdometerRow>();
    for (const r of rows) if (r.source === "telematics") lastOfMonth.set(ctx.day(r.recorded_at)!.slice(0, 7), r);
    const keep = new Set(lastOfMonth.values());
    rows = rows.filter((r) => r.source !== "telematics" || keep.has(r));
  }
  section.blocks = [{
    kind: "table",
    columns: ["rptColDate", "rptColOdometer", "rptColSource"].map((k) => ctx.tr(k)),
    // Подпись источника — одной функцией на всё приложение (`sourceLabelKey`): своя
    // карта в каждом построителе уже стоила слова «undefined» в досье, когда журнал
    // научился писать `monthly_round`, а карта осталась на трёх источниках.
    rows: rows.map((r) => [ctx.date(r.recorded_at), kmCell(ctx, r.odometer), ctx.tr(sourceLabelKey(r.source))]),
    numeric: [false, true, false],
  }];
  return section;
}
