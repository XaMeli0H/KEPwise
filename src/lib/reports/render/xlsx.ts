// Excel из нейтрального документа (спек § 5.4): лист сводки и по листу на раздел.
// Оформления нет — только то, что нужно для работы с цифрами: жирная шапка, закреплённая
// первая шапка, числа — числами, ширина колонок по содержимому. Картинок в Excel нет.
import ExcelJS from "exceljs";
import { isImageCell, type NumFormat, type ReportBlock, type ReportDocument, type ReportSection } from "@/lib/reports/document";

/** Предел длины имени листа в формате xlsx. */
const SHEET_NAME_MAX = 31;
const AMBER = "FFB45309";

/**
 * Формат числовых ячеек. Процент бака хранится как 80, а не 0,8 — поэтому знак процента
 * литералом, а не «0 %» (тот умножил бы на 100). Даты остаются текстом в языке документа.
 */
const NUM_FMT: Record<NumFormat, string> = {
  money: '#,##0.00 "€"',
  km: "#,##0",
  decimal: "#,##0.0",
  percent: '0" %"',
  integer: "0",
};

/** Запрещённые в имени листа знаки → пробел; апостроф по краям Excel тоже не принимает. */
function cleanSheetName(s: string): string {
  return s.replace(/[\\/?*[\]:]/g, " ").replace(/\s+/g, " ").replace(/^'+|'+$/g, "").trim();
}

/** Имя листа: суффикс «(intern)» не срезается длинным заголовком; одинаковые — с номером. */
function sheetName(title: string, suffix: string, taken: Set<string>): string {
  const tail = suffix ? ` ${suffix}` : "";
  const base = cleanSheetName(title).slice(0, SHEET_NAME_MAX - tail.length).trim() || "—";
  let name = `${base}${tail}`;
  for (let n = 2; taken.has(name.toLowerCase()); n++) {
    const num = ` ${n}`;
    name = `${base.slice(0, SHEET_NAME_MAX - tail.length - num.length).trim()}${num}${tail}`;
  }
  taken.add(name.toLowerCase());
  return name;
}

export async function renderXlsx(doc: ReportDocument): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = "KEPwise";
  const taken = new Set<string>();

  const summary = wb.addWorksheet(sheetName(doc.summaryTitle, "", taken));
  summary.addRow([doc.title]).font = { bold: true, size: 14 };
  summary.addRow([doc.subject]);
  summary.addRow([doc.period]);
  summary.addRow([doc.company, doc.generatedAt]);
  summary.addRow([]);
  summary.addRow([doc.summaryTitle]).font = { bold: true };
  for (const t of doc.summary.tiles) summary.addRow([t.label, t.value, t.note ?? ""]);
  summary.addRow([]);
  summary.addRow([doc.factsTitle]).font = { bold: true };
  for (const f of doc.summary.facts) summary.addRow([f.label, f.value]);
  summary.addRow([doc.summary.factsAsOf]).font = { italic: true };
  fitColumns(summary);

  for (const sec of doc.sections) addSection(wb, doc, sec, taken);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

function addSection(wb: ExcelJS.Workbook, doc: ReportDocument, sec: ReportSection, taken: Set<string>) {
  const ws = wb.addWorksheet(sheetName(sec.title, sec.internal ? `(${doc.internalShort})` : "", taken));
  // Внутренний раздел: первая строка — предупреждение, чтобы файл не ушёл наружу незамеченным.
  if (sec.internal) ws.addRow([doc.internalMark]).font = { bold: true, color: { argb: AMBER } };
  else ws.addRow([sec.title]).font = { bold: true };

  let frozen = false;
  const header = (values: string[]) => {
    const row = ws.addRow(values);
    row.font = { bold: true };
    // Закрепляем первую шапку, если она у верха листа; ниже закрепление съело бы экран.
    if (!frozen && row.number <= 4) {
      ws.views = [{ state: "frozen", ySplit: row.number }];
    }
    frozen = true;
  };

  for (const b of sec.blocks) addBlock(ws, doc, b, header);
  fitColumns(ws);
}

function addBlock(ws: ExcelJS.Worksheet, doc: ReportDocument, b: ReportBlock, header: (values: string[]) => void) {
  switch (b.kind) {
    case "empty":
      ws.addRow([b.text]).font = { italic: true };
      return;
    case "note":
      ws.addRow([b.text]).font = { italic: true };
      return;
    case "kv":
      for (const r of b.rows) ws.addRow([r.label, r.value]);
      ws.addRow([]);
      return;
    case "table":
      if (b.title) ws.addRow([b.title]).font = { bold: true, italic: true };
      header(b.columns);
      for (const r of b.rows) {
        const row = ws.addRow(r.map((v, i) => {
          // Не внесено — пустая ячейка, а не текст «—»: сумма в Excel по колонке не ломается.
          if (v === null) return null;
          // Картинок в Excel нет (спек § 7): от клетки с подписью остаётся её
          // текст — «Отсутствовал · отпуск» или пусто там, где подпись была.
          if (isImageCell(v)) return v.text || null;
          if (typeof v === "object") return v.n;
          // Голое число остаётся числом только в числовой колонке; в текстовой — текстом.
          if (b.numeric?.[i] && typeof v === "number") return v;
          return typeof v === "number" ? String(v) : v;
        }));
        r.forEach((v, i) => {
          if (v === null || typeof v !== "object" || isImageCell(v) || v.n === null) return;
          // Целое в десятичной колонке (литры без дробной части) — без «,0».
          row.getCell(i + 1).numFmt = v.fmt === "decimal" && Number.isInteger(v.n) ? NUM_FMT.km : NUM_FMT[v.fmt];
        });
      }
      ws.addRow([]);
      return;
    case "timeline":
      header([...doc.timelineColumns]);
      for (const it of b.items) ws.addRow([it.date, it.kindLabel, it.text]);
      ws.addRow([]);
      return;
    case "images":
      // Картинки в Excel не вшиваем (спек § 7): выбор уровня вложений для Excel скрыт.
      return;
    case "signline":
      // Линию рисовать негде, но кто должен подписать — остаётся строкой.
      ws.addRow([b.label, b.name]);
      ws.addRow([]);
      return;
    default: {
      const never: never = b;
      throw new Error(`xlsx: unknown block ${JSON.stringify(never)}`);
    }
  }
}

/** Ширина колонки — по самому длинному значению, в пределах 8–60 знаков. */
function fitColumns(ws: ExcelJS.Worksheet) {
  const widths: number[] = [];
  ws.eachRow((row) => {
    row.eachCell((cell, col) => {
      const v = cell.value;
      const len = v === null || v === undefined ? 0 : String(v).length;
      // Длинная строка-предупреждение в первой колонке не должна раздувать всю колонку.
      if (row.cellCount === 1 && len > 30) return;
      widths[col - 1] = Math.max(widths[col - 1] ?? 0, len);
    });
  });
  widths.forEach((w, i) => {
    ws.getColumn(i + 1).width = Math.min(60, Math.max(8, (w ?? 0) + 2));
  });
}
