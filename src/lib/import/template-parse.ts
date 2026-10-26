// src/lib/import/template-parse.ts — детерминированный разбор НАШЕГО шаблона.
// Никакого ИИ: структура известна заранее, поэтому разбор мгновенный, бесплатный
// и повторяемый. Результат — тот же `AnalyzeResult`, что отдаёт ИИ-ветка, так что
// предпросмотр, дубли и запись работают без изменений.
//
// Файл узнаётся по скрытому листу-маркеру (см. `template-file.ts`). Колонки
// сопоставляются по скрытой строке технических ключей; если клиент её удалил —
// по видимой шапке, причём на любом из 6 языков.
import ExcelJS from "exceljs";
import { LOCALES, t } from "@/lib/i18n/messages";
import { coerceCell, isEmpty, looksWrong, norm, type Raw } from "./values";
import type { AnalyzeResult, TemplateIssue } from "./schema";
import { MARKER_SHEET, TEMPLATE_MAGIC } from "./template-file";
import {
  TEMPLATE_SHEETS,
  legacyColumnsOf,
  type TemplateColumn,
  type TemplateSheet,
} from "./template-schema";
import { clearableColumns } from "./clearing";

export type { TemplateIssue };

export type TemplateParse = {
  version: number;
  result: AnalyzeResult;
  issues: TemplateIssue[];
};

function rawOf(cell: ExcelJS.Cell): Raw {
  const v = cell.value;
  if (v == null) return null;
  if (v instanceof Date) return v;
  if (typeof v === "number" || typeof v === "string" || typeof v === "boolean") return v;
  const o = v as { text?: unknown; result?: unknown; richText?: { text?: string }[] };
  if (typeof o.text === "string") return o.text;
  if (Array.isArray(o.richText)) return o.richText.map((r) => r.text ?? "").join("");
  if (o.result != null) return o.result as Raw;
  return null;
}

/**
 * Колонки, которые разбор узнаёт на листе: нынешние и старые, которых генератор
 * больше не пишет (адрес одной строкой до 215), — старый файл клиента не должен
 * терять данные.
 */
function readable(sheet: TemplateSheet): TemplateColumn[] {
  return [...sheet.columns, ...legacyColumnsOf(sheet.key)];
}

/** Подписи шапки на всех языках → технический ключ (запасной путь). */
function headerLookup(sheet: TemplateSheet): Map<string, string> {
  const map = new Map<string, string>();
  for (const col of readable(sheet)) {
    for (const locale of LOCALES) map.set(norm(t(locale, col.labelKey)), col.key);
    for (const legacy of col.legacyLabels ?? []) map.set(norm(legacy), col.key);
  }
  return map;
}

type SheetLayout = { columns: Map<number, TemplateColumn>; firstDataRow: number };

/**
 * Ключи, которые есть ТОЛЬКО у этого листа. По общим ключам («record_id»,
 * «tour_number») лист опознавать нельзя: их достаточно, чтобы принять лист
 * сотрудников за автопарк — и каждая строка выгрузки давала бы ложное «нет
 * госномера».
 */
const DISTINCTIVE = new Map<string, Set<string>>(
  TEMPLATE_SHEETS.map((sheet) => {
    const others = new Set(
      TEMPLATE_SHEETS.filter((s) => s.key !== sheet.key).flatMap((s) => s.columns.map((c) => c.key)),
    );
    return [sheet.key, new Set(sheet.columns.map((c) => c.key).filter((k) => !others.has(k)))];
  }),
);

/**
 * Технические ключи в скрытой первой строке. Только они (или лист-маркер)
 * опознают наш файл: совпадение видимых подписей опознанием НЕ считается —
 * у любого немецкого файла шапка «Kennzeichen | Marke» совпала бы с нашей,
 * и чужой файл ушёл бы мимо ИИ, потеряв всё, чего нет в шаблоне.
 */
function technicalKeys(ws: ExcelJS.Worksheet, sheet: TemplateSheet): Map<number, TemplateColumn> {
  const byKey = new Map(readable(sheet).map((c) => [c.key, c]));
  const found = new Map<number, TemplateColumn>();
  const row = ws.getRow(1);
  for (let c = 1; c <= Math.max(ws.columnCount, readable(sheet).length); c++) {
    const raw = rawOf(row.getCell(c));
    if (typeof raw !== "string") continue;
    const col = byKey.get(raw.trim());
    if (col) found.set(c, col);
  }
  return found;
}

/** Достаточно ли своих, неразделяемых ключей, чтобы признать лист этим листом. */
function looksLikeSheet(ws: ExcelJS.Worksheet, sheet: TemplateSheet): boolean {
  const own = DISTINCTIVE.get(sheet.key)!;
  let hits = 0;
  for (const col of technicalKeys(ws, sheet).values()) if (own.has(col.key)) hits++;
  return hits >= 2;
}

function layoutOf(ws: ExcelJS.Worksheet, sheet: TemplateSheet): SheetLayout {
  const byKey = new Map(readable(sheet).map((c) => [c.key, c]));
  const headers = headerLookup(sheet);
  const width = Math.max(ws.columnCount, readable(sheet).length);

  // Обычный файл: строка 1 — технические ключи, строка 2 — шапка, данные с 3-й.
  const technical = technicalKeys(ws, sheet);
  if (technical.size >= 2) return { columns: technical, firstDataRow: 3 };

  // Клиент удалил скрытую строку: опираемся на видимую шапку.
  for (const headerRow of [1, 2]) {
    const found = new Map<number, TemplateColumn>();
    const row = ws.getRow(headerRow);
    for (let c = 1; c <= width; c++) {
      const raw = rawOf(row.getCell(c));
      if (typeof raw !== "string") continue;
      const key = headers.get(norm(raw.replace(/\*/g, "")));
      const col = key ? byKey.get(key) : undefined;
      if (col) found.set(c, col);
    }
    if (found.size >= 2) return { columns: found, firstDataRow: headerRow + 1 };
  }
  return { columns: new Map(), firstDataRow: 3 };
}

/** Лист по имени из маркера, по локализованному названию или по ключам колонок. */
function findSheet(
  wb: ExcelJS.Workbook,
  sheet: TemplateSheet,
  named: Map<string, string>,
): ExcelJS.Worksheet | undefined {
  // Маркер перечисляет ровно те листы, что есть в файле. Раз он на месте — верим
  // ему одному: файл одного направления не должен искать в себе остальные.
  if (named.size) {
    const fromMarker = named.get(sheet.key);
    return fromMarker ? wb.getWorksheet(fromMarker) : undefined;
  }
  for (const locale of LOCALES) {
    const ws = wb.getWorksheet(t(locale, sheet.titleKey));
    if (ws && looksLikeSheet(ws, sheet)) return ws;
  }
  return wb.worksheets.find((ws) => looksLikeSheet(ws, sheet));
}

function emptyResult(): AnalyzeResult {
  return {
    confidence: 1,
    notes: "",
    vehicles: [],
    employees: [],
    cards: [],
    leaves: [],
    damages: [],
    inventory: [],
    fines: [],
  };
}

/**
 * Разбирает заполненный шаблон. Возвращает `null`, если это не наш файл —
 * тогда импорт уходит по прежней дороге, к ИИ.
 */
export async function parseTemplateWorkbook(buf: Buffer): Promise<TemplateParse | null> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf as unknown as Parameters<typeof wb.xlsx.load>[0]);

  const marker = wb.getWorksheet(MARKER_SHEET);
  const magic = marker ? rawOf(marker.getRow(1).getCell(1)) : null;
  const named = new Map<string, string>();
  let version = 0;
  if (magic === TEMPLATE_MAGIC && marker) {
    version = Number(rawOf(marker.getRow(1).getCell(2))) || 0;
    for (let r = 2; r <= 1 + TEMPLATE_SHEETS.length; r++) {
      const key = rawOf(marker.getRow(r).getCell(1));
      const name = rawOf(marker.getRow(r).getCell(2));
      if (typeof key === "string" && typeof name === "string") named.set(key, name);
    }
  } else {
    // Маркер мог не пережить пересохранение в стороннем редакторе — тогда
    // опознаём файл по скрытым ключам колонок.
    const recognized = TEMPLATE_SHEETS.some((sheet) =>
      wb.worksheets.some((ws) => looksLikeSheet(ws, sheet)),
    );
    if (!recognized) return null;
  }

  const result = emptyResult();
  const issues: TemplateIssue[] = [];

  for (const sheet of TEMPLATE_SHEETS) {
    const ws = findSheet(wb, sheet, named);
    if (!ws) continue;
    const { columns, firstDataRow } = layoutOf(ws, sheet);
    if (!columns.size) continue;
    const required = sheet.columns.find((c) => c.required)!;
    const clearable = new Set(clearableColumns(sheet.key));
    // Один водитель — одна машина: повтор в файле оставляем без закрепления,
    // иначе запись упёрлась бы в уникальный индекс уже в базе.
    const driverAt = new Map<string, number>();

    for (let r = firstDataRow; r <= ws.rowCount; r++) {
      const row = ws.getRow(r);
      const cells = [...columns.entries()].map(([at, col]) => ({ col, raw: rawOf(row.getCell(at)) }));
      if (cells.every(({ raw }) => isEmpty(raw))) continue;

      // Строку разбираем теми же функциями, что и правку в предпросмотре, —
      // иначе исправленное значение уехало бы в базу не таким, как показано.
      const candidate: Record<string, string | number | boolean | string[]> = { row: r };
      // Опустевшие ячейки запоминаем отдельно: в строке из нашей выгрузки это
      // просьба стереть значение, а не отсутствие данных (см. clearing.ts).
      const emptied: string[] = [];
      for (const { col, raw } of cells) {
        if (isEmpty(raw)) {
          if (clearable.has(col.key)) emptied.push(col.key);
          continue;
        }
        const { value, error } = coerceCell(col, raw);
        if (error && sheet.key === "inventory" && col.type === "enum") {
          // Вид, категория, единица «Инвентаря»: непонятный текст не теряем —
          // план строки (inventory-rows.ts) сделает из него ошибку строки, а не
          // молча «Прочее» (спек 6.1 п. 2: неизвестный вид — ошибка).
          candidate[col.key] = String(raw).trim();
        } else if (error && sheet.key === "fines" && col.type === "date") {
          // Дату штрафа не теряем: «08..11.2021» план строки (fines-rows.ts) прочитает
          // сам или пропустит строку с причиной и заметкой «Datum in Tabelle».
          candidate[col.key] = String(raw).trim();
        } else if (error) issues.push({ sheet: sheet.key, row: r, column: col.key, reason: "value" });
        else if (value !== undefined) candidate[col.key] = value;
      }

      if (candidate[required.key] == null) {
        issues.push({ sheet: sheet.key, row: r, column: required.key, reason: "required" });
        continue;
      }

      for (const [key, value] of Object.entries(candidate)) {
        // Проверки опечаток знают сотрудников и машины: «модель» вещи — не модель фургона,
        // а штрафы разбирает импорт (fines-parse.ts).
        if (sheet.key === "inventory" || sheet.key === "fines") break;
        if (key !== "row" && !Array.isArray(value) && looksWrong(key, value)) {
          issues.push({ sheet: sheet.key, row: r, column: key, reason: "suspect" });
        }
      }

      if (sheet.key === "vehicles" && typeof candidate.driver_ref === "string") {
        const driver = norm(candidate.driver_ref);
        if (driverAt.has(driver)) {
          issues.push({ sheet: sheet.key, row: r, column: "driver_ref", reason: "duplicate" });
          delete candidate.driver_ref;
        } else {
          driverAt.set(driver, r);
        }
      }

      // Стирать разрешено только по строке, которую человек получил заполненной.
      if (typeof candidate.record_id === "string" && emptied.length) {
        candidate.cleared = emptied;
      }

      if (sheet.key === "employees") {
        // Приложение хранит и составное имя: собираем его здесь, чтобы дальше
        // работали и сверка дублей, и привязка водителя к машине.
        const full = [candidate.first_name, candidate.last_name]
          .filter((v) => typeof v === "string" && v.trim())
          .join(" ");
        if (full) candidate.full_name = full;
        result.employees.push(candidate);
      } else if (sheet.key === "vehicles") {
        result.vehicles.push(candidate);
      } else if (sheet.key === "inventory") {
        result.inventory.push(candidate);
      } else if (sheet.key === "fines") {
        result.fines.push(candidate);
      } else {
        result.cards.push(candidate);
      }
    }
  }

  return { version, result, issues };
}
