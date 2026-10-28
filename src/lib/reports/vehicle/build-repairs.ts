// Раздел «Ремонты и расходы» (спек § 6.2) — ВНУТРЕННИЙ: единственное место досье,
// где печатаются цены работ и запчастей. Все этапы ремонта, как плитка сводки
// (build-summary.ts): иначе число на плитке расходилось бы со строками раздела.
//
// Веркштат 11.10: этапы new / in_progress / done / cancelled; отменённый ремонт виден с
// причиной, но в суммах нулевой; «выполненная работа» (recorded) помечена; запчасти идут
// строками под ремонтом (название, количество и единица, цена за единицу, сумма), а
// запчасть с неизвестной ценой названа неизвестной и в сумму не входит — под таблицей
// об этом сказано отдельной строкой.
import type { ReportBlock, ReportSection } from "@/lib/reports/document";
import { eventInPeriod } from "@/lib/reports/period";
import { REPAIR_STAGE_KEY, WS_UNIT_KEY } from "@/lib/workshop/labels";
import { emptyBlock, emptyReason, kmCell, numCell, sectionShell, type BuildContext } from "./context";
import type { RepairRow, VehicleDossierData } from "./data";
import type { DossierParams } from "./params";
import { approxUnitPrice, partLineTotal, repairSums, round2 } from "./repair-sums";

/** Этап ремонта словами (общие подписи экрана ремонтов). */
export const repairStatusText = (ctx: BuildContext, status: string) =>
  status in REPAIR_STAGE_KEY ? ctx.tr(REPAIR_STAGE_KEY[status as keyof typeof REPAIR_STAGE_KEY]) : status;

/** Этап строкой раздела: у отменённого — с причиной («Storniert: Doppelt erfasst»). */
function statusCell(ctx: BuildContext, r: RepairRow): string {
  if (r.status === "cancelled" && r.cancel_reason.trim()) return ctx.tr("repairCancelledReason", { reason: r.cancel_reason.trim() });
  return repairStatusText(ctx, r.status);
}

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
  // Ноль — «не внесено», а не «0 €»: у нового ремонта цены ещё нет, у отменённого её нет вовсе.
  const money = (n: number) => numCell(n > 0 ? n : null, n > 0 ? ctx.money(n) : "—", "money");
  const sums = repairSums(repairs, data.repairParts);
  const rows: (string | ReturnType<typeof numCell>)[][] = [];
  for (const r of repairs) {
    const cancelled = r.status === "cancelled";
    const live = cancelled ? [] : data.repairParts.filter((x) => x.repair_id === r.id);
    const parts = round2(live.filter((x) => x.price_known).reduce((s, x) => s + partLineTotal(x), 0));
    const labor = cancelled ? 0 : r.labor_cost;
    const base = r.is_external && r.service_name ? `${r.description} — ${r.service_name}` : r.description;
    const work = r.kind === "recorded" ? `${base || "—"} · ${ctx.tr("repairKindRecorded")}` : base;
    rows.push([
      ctx.date(r.occurred_on),
      work || "—",
      kmCell(ctx, r.odometer),
      statusCell(ctx, r),
      money(parts),
      money(labor),
      money(parts + labor),
      r.invoice_number || "—",
    ]);
    // Запчасти строками под ремонтом. Суммы в строке — текстом: числовые ячейки колонок
    // остаются у самого ремонта, иначе сумма колонки в Excel посчитала бы запчасти дважды.
    for (const x of live) {
      const unit = ctx.tr(WS_UNIT_KEY[x.unit]);
      // Сумма по партиям (279) не равна количество × округлённая цена — цену помечаем «~».
      const approx = approxUnitPrice(x) ? "~" : "";
      const line = x.price_known
        ? `– ${x.name} · ${ctx.number(x.quantity, 2)} ${unit} × ${approx}${ctx.money(x.unit_price)} = ${ctx.money(partLineTotal(x))}`
        : `– ${x.name} · ${ctx.number(x.quantity, 2)} ${unit} · ${ctx.tr("repairPartPriceUnknown")}`;
      rows.push(["", line, "", "", "", "", "", ""]);
    }
  }
  rows.push(["", ctx.tr("rptColTotal"), "", "", money(sums.parts), money(sums.labor), money(round2(sums.parts + sums.labor)), ""]);
  const blocks: ReportBlock[] = [{
    kind: "table",
    columns: ["rptColDate", "rptColWork", "rptColOdometer", "rptColStatus", "rptColParts", "rptColLabor", "rptColTotal", "rptColInvoice"].map((k) => ctx.tr(k)),
    rows,
    numeric: [false, false, true, false, true, true, true, false],
  }];
  if (sums.unknownPrice > 0) blocks.push({ kind: "note", text: ctx.tr("repairTotalsUnknown", { n: sums.unknownPrice }) });
  if (repairs.some((r) => r.status === "cancelled")) blocks.push({ kind: "note", text: ctx.tr("rptRepairsCancelledNote") });
  section.blocks = blocks;
  return section;
}
