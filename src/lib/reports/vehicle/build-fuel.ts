// Раздел «Топливо — итоги по месяцам» (спек § 6.3) — ВНУТРЕННИЙ. Одна строка на
// итог месяца. Расход каждой строки — то же правило fuelConsumption, что у плитки
// сводки, суженное до одного месяца: второй формулы нет.
import type { ReportSection } from "@/lib/reports/document";
import { eventInPeriod } from "@/lib/reports/period";
import { emptyBlock, emptyReason, numCell, sectionShell, type BuildContext } from "./context";
import type { VehicleDossierData } from "./data";
import { fuelConsumption } from "./fuel";
import type { DossierParams } from "./params";

export const fuelAmount = (ctx: BuildContext, n: number) => ctx.number(n, Number.isInteger(n) ? 0 : 1);

export function buildFuel(data: VehicleDossierData, params: DossierParams, ctx: BuildContext): ReportSection {
  const section = sectionShell("fuel", ctx);
  const rows = data.fuel
    .filter((r) => eventInPeriod(r.period_month, params.period))
    .sort((a, b) => a.period_month.localeCompare(b.period_month));
  const reason = emptyReason(data.fuel.length, rows.length);
  if (reason) {
    section.blocks = [emptyBlock(ctx, reason)];
    return section;
  }
  const electric = data.vehicle.fuel_type === "electric";
  const km = (n: number) => numCell(n > 0 ? n : null, n > 0 ? `${ctx.number(n)} ${ctx.tr("km")}` : "—", "km");
  const per100 = (n: number | null) => numCell(n, n === null ? "—" : ctx.number(n, 1), "decimal");
  const amount = (n: number) => numCell(n, fuelAmount(ctx, n), "decimal");
  const table = rows.map((r) => {
    const month = r.period_month.slice(0, 10);
    const c = fuelConsumption(data.fuel, data.fuelBefore, { from: month, to: month });
    return [ctx.month(r.period_month), amount(r.liters), km(c.km), per100(c.per100)];
  });
  const total = fuelConsumption(data.fuel, data.fuelBefore, params.period);
  table.push([ctx.tr("rptColTotal"), amount(rows.reduce((sum, r) => sum + r.liters, 0)), km(total.km), per100(total.per100)]);
  section.blocks = [{
    kind: "table",
    columns: ["rptColMonth", electric ? "rptColKwh" : "rptColLiters", "rptColDistance", electric ? "rptColPer100Kwh" : "rptColPer100"].map((k) => ctx.tr(k)),
    rows: table,
    numeric: [false, true, true, true],
  }];
  // Сумма месяцев и то, что вошло в расход, расходятся, когда у месяца нет пробега:
  // его количество ушло в следующий месяц или (хвост) не вошло никуда. Говорим прямо.
  const shownAmount = rows.reduce((s, r) => s + r.liters, 0);
  if (rows.some((r) => r.odometer === null) || Math.abs(shownAmount - total.liters) > 1e-6) {
    section.blocks.push({ kind: "note", text: ctx.tr(electric ? "rptFuelCarryNoteKwh" : "rptFuelCarryNote") });
  }
  return section;
}
