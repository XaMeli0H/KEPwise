// Строки выгрузки «Отпуска и отсутствия» — чистая функция, чтобы правило про
// больничные проверялось тестом, а не держалось на читателе.
//
// 02.11 (просьба коллеги): порядок — по сотруднику, внутри по дате, чтобы все
// отсутствия человека за год шли подряд; колонка «Дни» — рабочие дни периода тем же
// правилом, что остаток отпуска (неделя фирмы, праздники земли). Для PDF строки
// собираются в блоки по сотруднику (`groupExportRowsByEmployee`).
import type { Cell } from "@/lib/export/workbook";

export type LeaveRow = { employee_id: string; leave_type: string; starts_on: string; ends_on: string; status: string };
export type SickRow = { employee_id: string; starts_on: string; ends_on: string | null };

export function schedulingExportRows(input: {
  leaves: LeaveRow[];
  sick: SickRow[];
  names: Map<string, string>;
  isProvider: boolean;
  tr: (key: string) => string;
  /**
   * Рабочие дни периода включительно — по правилу остатка отпуска локации сотрудника.
   * `to` = null — открытый больничный (ещё болеет): считать по сегодняшний день.
   */
  days: (employeeId: string, from: string, to: string | null) => number;
  /**
   * «Все локации» (07.10): подпись ТЕКУЩЕЙ локации сотрудника — первой колонкой (у
   * переехавшего строки отсутствий переписаны на новое депо). Нет — прежние колонки.
   */
  location?: Map<string, string>;
}): Cell[][] {
  const TYPE_KEY: Record<string, string> = { vacation: "vacation", unpaid: "unpaid", other: "otherLeave", parental: "parentalLeave" };
  const loc = input.location;
  const rows: Cell[][] = [];
  const at = (employeeId: string): Cell[] => (loc ? [loc.get(employeeId) ?? ""] : []);
  // Файл без пометки выглядел бы полным.
  if (input.isProvider) rows.push([input.tr("sickProviderBlocked"), "", "", "", "", "", ...(loc ? [""] : [])]);
  for (const l of input.leaves) {
    rows.push([
      ...at(l.employee_id),
      input.names.get(l.employee_id) ?? "—",
      input.tr(TYPE_KEY[l.leave_type] ?? "otherLeave"),
      l.starts_on,
      l.ends_on,
      input.days(l.employee_id, l.starts_on, l.ends_on),
      input.tr(l.status === "approved" ? "statusApproved" : "statusPlanned"),
    ]);
  }
  // Провайдеру больничные не отдаются никогда — даже если читатель их вернул (038).
  if (!input.isProvider) {
    for (const s of input.sick) {
      rows.push([
        ...at(s.employee_id),
        input.names.get(s.employee_id) ?? "—",
        input.tr("onSick"),
        s.starts_on,
        s.ends_on,
        input.days(s.employee_id, s.starts_on, s.ends_on),
        "",
      ]);
    }
  }
  const name = loc ? 1 : 0;
  const from = name + 2;
  // Пометка провайдера — первой строкой: у неё в колонке имени пусто.
  rows.sort(
    (a, b) =>
      String(a[name] ?? "").localeCompare(String(b[name] ?? "")) ||
      String(a[from] ?? "").localeCompare(String(b[from] ?? "")),
  );
  return rows;
}

export type EmployeeExportGroup = {
  /** «Имя» или «Имя · Локация». */
  title: string;
  /** Итог дней по видам в порядке первого появления: [подпись вида, дни]. */
  summary: [string, number][];
  /** Строки без колонок локации и имени: вид, с, по, дни, статус. */
  rows: Cell[][];
};

/**
 * Блоки по сотруднику для PDF: заголовок — имя (и локация), итог по видам, строки
 * без имени. Тёзки из разных локаций — разные блоки (ключ — локация + имя). Строка
 * без имени в первой ячейке (`skipFirstCell` — пометка провайдера) в блоки не идёт:
 * в PDF она становится пометкой над таблицей.
 */
export function groupExportRowsByEmployee(rows: Cell[][], opts: { withLoc: boolean; skipFirstCell?: string }): EmployeeExportGroup[] {
  const name = opts.withLoc ? 1 : 0;
  const out = new Map<string, EmployeeExportGroup>();
  for (const r of rows) {
    if (opts.skipFirstCell !== undefined && r[0] === opts.skipFirstCell) continue;
    const loc = opts.withLoc ? String(r[0] ?? "") : "";
    const who = String(r[name] ?? "");
    const key = `${loc}\u0000${who}`;
    let g = out.get(key);
    if (!g) {
      g = { title: loc ? `${who} · ${loc}` : who, summary: [], rows: [] };
      out.set(key, g);
    }
    const body = r.slice(name + 1);
    g.rows.push(body);
    const kind = String(body[0] ?? "");
    const n = typeof body[3] === "number" ? body[3] : 0;
    const hit = g.summary.find(([k]) => k === kind);
    if (hit) hit[1] += n;
    else g.summary.push([kind, n]);
  }
  return [...out.values()];
}
