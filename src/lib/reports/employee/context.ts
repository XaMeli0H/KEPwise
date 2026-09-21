// Контекст построителей досье сотрудника. Язык документа, пояс компании, формат чисел
// и дат — всё общее с досье машины, поэтому берётся оттуда, а не пишется второй раз:
// разойдясь, два досье начали бы печатать одну и ту же дату по-разному.
// Своё здесь только одно — заготовка раздела по реестру EMPLOYEE_SECTIONS.
import type { ReportSection } from "@/lib/reports/document";
import { emptyBlock, emptyReason, makeContext, numCell, type BuildContext } from "@/lib/reports/vehicle/context";
import { EMPLOYEE_SECTIONS, type EmployeeSectionId } from "./params";

export { emptyBlock, emptyReason, makeContext, numCell };
export type { BuildContext };

/** Заготовка раздела: заголовок и признаки «внутренний / личный» из реестра разделов. */
export function sectionShell(id: EmployeeSectionId, ctx: BuildContext): ReportSection {
  const def = EMPLOYEE_SECTIONS.find((s) => s.id === id)!;
  return { id, title: ctx.tr(def.titleKey), internal: def.internal, personal: def.personal, blocks: [] };
}

/** Сумма в евро ячейкой: текст — в языке документа, число — только проставленная сумма. */
export function moneyCell(ctx: BuildContext, amount: number | null) {
  return numCell(amount, amount === null ? "—" : ctx.money(amount), "money");
}

/** Дни ячейкой: 0 печатается как 0 — это не «не внесено», а «ни дня не списано». */
export function daysCell(ctx: BuildContext, days: number | null) {
  return numCell(days, days === null ? "—" : ctx.number(days), "integer");
}
