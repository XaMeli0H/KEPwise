// Раздел «Штрафы»: письма, где водителем записан этот человек.
//
// Раздел есть ТОЛЬКО при праве «ДТП и штрафы» — иначе его нет вовсе (params.ts): ноль
// у водителя с тремя штрафами хуже отсутствия раздела. Статус не хранится в базе, его
// даёт одно правило на продукт — `fineStatus`; аннулированное письмо остаётся в истории
// со статусом «Fehlerhaft», но в сумму не входит: расходом фирмы оно больше не является.
//
// Штраф — СОБЫТИЕ: в период попадает по дате нарушения (occurred_at), в поясе компании.
import { fineStatus } from "@/lib/incidents/fine-status";
import { FINE_KIND_KEY, FINE_STATUS_KEY } from "@/lib/incidents/fine-labels";
import type { ReportBlock, ReportSection } from "@/lib/reports/document";
import { eventInPeriod } from "@/lib/reports/period";
import { emptyBlock, emptyReason, moneyCell, sectionShell, type BuildContext } from "./context";
import type { EmployeeDossierData, FineRow } from "./data";
import type { EmployeeDossierParams } from "./params";
import { vehicleLabel } from "./vehicle-label";

export function finesInPeriod(data: EmployeeDossierData, params: EmployeeDossierParams, ctx: BuildContext): FineRow[] {
  return data.fines
    .filter((f) => eventInPeriod(ctx.day(f.occurred_at), params.period))
    .sort((a, b) => Date.parse(a.occurred_at) - Date.parse(b.occurred_at));
}

/** Сумма штрафов за период. Аннулированные и письма без суммы не складываются. */
export function finesTotal(rows: FineRow[]): number {
  return rows.reduce((s, f) => (f.voided_at ? s : s + (f.amount ?? 0)), 0);
}

export function buildFines(data: EmployeeDossierData, params: EmployeeDossierParams, ctx: BuildContext): ReportSection {
  const section = sectionShell("fines", ctx);
  const rows = finesInPeriod(data, params, ctx);
  const reason = emptyReason(data.fines.length, rows.length);
  if (reason) {
    section.blocks = [emptyBlock(ctx, reason)];
    return section;
  }
  const blocks: ReportBlock[] = [{
    kind: "table",
    columns: ["rptColDate", "fineKind", "vehicle", "rptColAmount", "fineAuthority", "fineCaseNumber", "rptColStatus"].map((k) => ctx.tr(k)),
    numeric: [false, false, false, true, false, false, false],
    rows: rows.map((f) => [
      ctx.date(f.occurred_at),
      ctx.tr(FINE_KIND_KEY[f.kind as keyof typeof FINE_KIND_KEY] ?? "fineKindOther"),
      // Машины нет в парке (импорт старых штрафов) — номер из письма.
      vehicleLabel(data, f.vehicle_id) !== "—" ? vehicleLabel(data, f.vehicle_id) : f.plate_text || "—",
      moneyCell(ctx, f.voided_at ? null : f.amount),
      f.authority || "—",
      f.case_number || "—",
      ctx.tr(FINE_STATUS_KEY[fineStatus(f)]),
    ]),
  }];
  const total = finesTotal(rows);
  if (total > 0) blocks.push({ kind: "note", text: ctx.tr("rptFinesTotal", { amount: ctx.money(total) }) });
  // Аннулированные видны в таблице, но вне суммы — разницу объясняем прямо в документе.
  if (rows.some((f) => f.voided_at)) blocks.push({ kind: "note", text: ctx.tr("rptVoidedOutOfTotals") });
  section.blocks = blocks;
  return section;
}
