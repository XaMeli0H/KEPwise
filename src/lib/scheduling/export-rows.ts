// Строки выгрузки «Отпуска и отсутствия» — чистая функция, чтобы правило про
// больничные проверялось тестом, а не держалось на читателе.
import type { Cell } from "@/lib/export/workbook";

export type LeaveRow = { employee_id: string; leave_type: string; starts_on: string; ends_on: string; status: string };
export type SickRow = { employee_id: string; starts_on: string; ends_on: string };

export function schedulingExportRows(input: {
  leaves: LeaveRow[];
  sick: SickRow[];
  names: Map<string, string>;
  isProvider: boolean;
  tr: (key: string) => string;
  /**
   * «Все локации» (07.10): подпись ТЕКУЩЕЙ локации сотрудника — первой колонкой (у
   * переехавшего строки отсутствий переписаны на новое депо). Нет — прежние 5 колонок.
   */
  location?: Map<string, string>;
}): Cell[][] {
  const TYPE_KEY: Record<string, string> = { vacation: "vacation", unpaid: "unpaid", other: "otherLeave" };
  const loc = input.location;
  const rows: Cell[][] = [];
  const at = (employeeId: string): Cell[] => (loc ? [loc.get(employeeId) ?? ""] : []);
  // Файл без пометки выглядел бы полным.
  if (input.isProvider) rows.push([input.tr("sickProviderBlocked"), "", "", "", "", ...(loc ? [""] : [])]);
  for (const l of input.leaves) {
    rows.push([
      ...at(l.employee_id),
      input.names.get(l.employee_id) ?? "—",
      input.tr(TYPE_KEY[l.leave_type] ?? "otherLeave"),
      l.starts_on,
      l.ends_on,
      input.tr(l.status === "approved" ? "statusApproved" : "statusPlanned"),
    ]);
  }
  // Провайдеру больничные не отдаются никогда — даже если читатель их вернул (038).
  if (!input.isProvider) {
    for (const s of input.sick) {
      rows.push([...at(s.employee_id), input.names.get(s.employee_id) ?? "—", input.tr("onSick"), s.starts_on, s.ends_on, ""]);
    }
  }
  const from = loc ? 3 : 2;
  rows.sort((a, b) => String(a[from] ?? "").localeCompare(String(b[from] ?? "")));
  return rows;
}
