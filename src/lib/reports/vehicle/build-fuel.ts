// Раздел «Топливо — итоги по месяцам» (спек § 6.3) — ВНУТРЕННИЙ. Одна строка на
// итог месяца. Расход каждой строки — то же правило fuelConsumption, что у плитки
// сводки, суженное до одного месяца: второй формулы нет.
//
// Литры строки — заправки месяца; км и расход — между показаниями пробега, по дням. Когда
// показания не легли на границы месяца (`estimated`), тройка «литры · км · расход» не делится
// ровно — такие км и расход печатаются со знаком «~», и под таблицей стоит пояснение.
// Знак — «~», а не «≈», как на экране аналитики: «≈» (U+2248) нет ни в Noto Sans, ни в
// Noto Sans Symbols из `render/fonts`, PDF напечатал бы пустое место.
import { productLabelKey } from "@/lib/fuel-audit/labels";
import { mainProductOf } from "@/lib/fuel-audit/monthly-fuel";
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
  const approx = (est: boolean) => (est ? "~ " : "");
  const km = (n: number, est = false) => numCell(n > 0 ? n : null, n > 0 ? `${approx(est)}${ctx.number(n)} ${ctx.tr("km")}` : "—", "km");
  const per100 = (n: number | null, est = false) => numCell(n, n === null ? "—" : `${approx(est)}${ctx.number(n, 1)}`, "decimal");
  const amount = (n: number) => numCell(n, fuelAmount(ctx, n), "decimal");
  // Основное топливо — с км и расходом; другие продукты (AdBlue, чужое топливо) — строкой с названием
  // продукта и литрами, без км и расхода, и в итог не входят.
  const main = mainProductOf(data.vehicle.fuel_type);
  const mainRows = rows.filter((r) => r.product === main);
  const table = rows.map((r) => [
    r.product === main ? ctx.month(r.period_month) : `${ctx.month(r.period_month)} · ${ctx.tr(productLabelKey(r.product))}`,
    amount(r.liters), km(r.km ?? 0, r.estimated === true), per100(r.per100, r.estimated === true),
  ]);
  const total = fuelConsumption(data.fuel, params.period);
  // Итог складывается из тех же месяцев: есть оценочный месяц с пробегом — оценочен и итог.
  const anyEstimated = mainRows.some((r) => r.estimated === true && r.km !== null && r.km > 0);
  if (mainRows.length) table.push([ctx.tr("rptColTotal"), amount(mainRows.reduce((sum, r) => sum + r.liters, 0)), km(total.km, anyEstimated), per100(total.per100, anyEstimated)]);
  section.blocks = [{
    kind: "table",
    columns: ["rptColMonth", electric ? "rptColKwh" : "rptColLiters", "rptColDistance", electric ? "rptColPer100Kwh" : "rptColPer100"].map((k) => ctx.tr(k)),
    rows: table,
    numeric: [false, true, true, true],
  }];
  // Итоговый расход считается по месяцам с пробегом; если в периоде есть месяцы без него
  // (одометр не снимали), их количество в расход не входит — говорим прямо.
  if (mainRows.some((r) => r.km === null)) {
    section.blocks.push({ kind: "note", text: ctx.tr(electric ? "rptFuelCarryNoteKwh" : "rptFuelCarryNote") });
  }
  if (anyEstimated) {
    section.blocks.push({ kind: "note", text: ctx.tr(electric ? "rptFuelEstimatedNoteKwh" : "rptFuelEstimatedNote") });
  }
  return section;
}
