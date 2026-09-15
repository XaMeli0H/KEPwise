// Раздел «Ремонты и расходы» (спек § 6.2) — ВНУТРЕННИЙ: единственное место досье,
// где печатаются цены работ и запчастей. Все статусы ремонта, как плитка сводки
// (build-summary.ts): иначе число на плитке расходилось бы со строками раздела.
import type { ReportSection } from "@/lib/reports/document";
import { eventInPeriod } from "@/lib/reports/period";
import { emptyBlock, emptyReason, kmCell, numCell, sectionShell, type BuildContext } from "./context";
import type { VehicleDossierData } from "./data";
import type { DossierParams } from "./params";

// Те же ключи, что у экрана ремонтов (src/lib/maintenance/labels.ts).
export const REPAIR_STATUS_KEY: Record<string, string> = {
  open: "repairOpen",
  in_progress: "repairInProgress",
  done: "repairDone",
};

export const repairStatusText = (ctx: BuildContext, status: string) =>
  REPAIR_STATUS_KEY[status] ? ctx.tr(REPAIR_STATUS_KEY[status]) : status;

export function buildRepairs(data: VehicleDossierData, params: DossierParams, ctx: BuildContext): ReportSection {
  const section = sectionShell("repairs", ctx);
  const repairs = data.repairs
    .filter((r) => eventInPeriod(r.occurred_on, params.period))
    .sort((a, b) => a.occurred_on.localeCompare(b.occurred_on) || a.id.localeCompare(b.id));
  const reason = emptyReason(data.repairs.length, repairs.length);
  if (reason) {
    section.blocks = [emptyBlock(ctx, reason)];
    return section;
  }
  // Ноль — «не внесено», а не «0 €»: у запланированного ремонта цены ещё нет.
  const money = (n: number) => numCell(n > 0 ? n : null, n > 0 ? ctx.money(n) : "—", "money");
  let partsSum = 0;
  let laborSum = 0;
  const rows = repairs.map((r) => {
    const parts = data.repairParts.filter((x) => x.repair_id === r.id).reduce((s, x) => s + x.cost, 0);
    partsSum += parts;
    laborSum += r.labor_cost;
    const work = r.is_external && r.service_name ? `${r.description} — ${r.service_name}` : r.description;
    return [
      ctx.date(r.occurred_on),
      work || "—",
      kmCell(ctx, r.odometer),
      repairStatusText(ctx, r.status),
      money(parts),
      money(r.labor_cost),
      money(parts + r.labor_cost),
      r.invoice_number || "—",
    ];
  });
  rows.push(["", ctx.tr("rptColTotal"), "", "", money(partsSum), money(laborSum), money(partsSum + laborSum), ""]);
  section.blocks = [{
    kind: "table",
    columns: ["rptColDate", "rptColWork", "rptColOdometer", "rptColStatus", "rptColParts", "rptColLabor", "rptColTotal", "rptColInvoice"].map((k) => ctx.tr(k)),
    rows,
    numeric: [false, false, true, false, true, true, true, false],
  }];
  return section;
}
