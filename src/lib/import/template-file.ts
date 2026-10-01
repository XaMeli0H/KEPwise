// src/lib/import/template-file.ts — генератор шаблонного xlsx для клиента.
// Файл собирается по словарю `template-schema.ts`; подписи — на языке того, кто
// скачивает. Разбор заполненного файла (`template-parse.ts`) опирается на два
// якоря, которые кладёт этот генератор:
//   1) скрытая первая строка каждого листа с техническими ключами колонок —
//      переставленную клиентом колонку она переносит вместе с ключом;
//   2) скрытый лист-маркер: подпись файла, версия шаблона, локаль и
//      соответствие «локализованное имя листа → технический ключ».
// Выпадающие списки ссылаются на диапазоны того же листа-маркера, а не на
// строку через запятую: подписи вроде «Lkw <3,5t» такую строку ломают.
import ExcelJS from "exceljs";
import { t, type Locale } from "@/lib/i18n/messages";
import { KEPWISE_LOGO_PNG, KEPWISE_LOGO_SIZE } from "./logo";
import { companyFileName } from "@/lib/export/file-name";
import {
  BASE_MAKES,
  BASE_MODELS,
  BOOL_OPTIONS,
  TEMPLATE_SHEETS,
  TEMPLATE_VERSION,
  type TemplateColumn,
  type TemplateOption,
  type TemplateSheetKey,
  type TemplateSuggest,
} from "./template-schema";

/**
 * Значения списков-подсказок: марки и модели уже заведённого парка, водители,
 * госномера. Их достаёт роут из базы организации — генератор остаётся чистым.
 */
export type TemplateSuggestions = Partial<Record<TemplateSuggest, string[]>>;

/**
 * Готовые строки для выгрузки: то, что уже заведено в системе. Ключи — те же
 * технические ключи колонок; значения — как в кандидатах импорта (канонические
 * `full_time`, `true`, ISO-даты). Подписи для перечислений и галочек генератор
 * подставит сам, чтобы выгрузка выглядела ровно как заполненный вручную файл.
 */
export type TemplateRows = Partial<Record<TemplateSheetKey, Record<string, unknown>[]>>;

/** Подпись в первой ячейке листа-маркера: по ней импорт узнаёт свой файл. */
export const TEMPLATE_MAGIC = "kepwise-import-template";
export const MARKER_SHEET = "_kepwise";

/** Сколько строк подготовить под данные (списки и рамка тянутся на них). */
const DATA_ROWS = 300;
/**
 * Первая колонка под значения выпадающих списков. Они лежат в скрытых колонках
 * ТОГО ЖЕ листа, далеко справа: ссылка на другой лист в проверке — ровно то, на
 * чём Google Sheets вис при загрузке файла. Заодно так безопаснее: вставка
 * широкого блока данных до этих колонок не достанет.
 */
// С анкетой (215) лист сотрудников дорос до 40 колонок — ровно сюда; сторож
// раскладки — employee-round-trip.test.ts.
export const OPTIONS_COL = 80;
/** Насколько назад предлагаем годы выпуска. */
const YEARS_BACK = 25;
/** Единый вид даты во всех локалях: разбор всё равно принимает и другие. */
const DATE_FORMAT = "DD.MM.YYYY";

export const HEADER_ROW = 2;
const FIRST_DATA_ROW = HEADER_ROW + 1;

// Фирменные цвета из README логотипа: navy #0A0F1C, синий #1D5CFF.
export const BRAND_NAVY = "FF0A0F1C";
export const BRAND_BLUE = "FF1D5CFF";

/**
 * `dataValidations` есть в exceljs, но не описан в его типах: публично типизирован
 * только `cell.dataValidation`, а поячеечная запись как раз и даёт пересекающиеся
 * диапазоны (см. комментарий у вызова).
 */
type SheetWithValidations = {
  dataValidations: { add(range: string, validation: ExcelJS.DataValidation): void };
};

function optionsOf(col: TemplateColumn): TemplateOption[] {
  if (col.type === "bool") return BOOL_OPTIONS;
  return col.type === "enum" ? (col.options ?? []) : [];
}

function colLetter(index: number): string {
  let n = index;
  let out = "";
  while (n > 0) {
    const rest = (n - 1) % 26;
    out = String.fromCharCode(65 + rest) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}


/**
 * Имя файла шаблона: название фирмы первым, потом направление и язык.
 *
 * Общая часть — в `companyFileName`: те же правила нужны и отчётным выгрузкам.
 */
export function templateFileName(
  orgName: string,
  sheet: string | undefined,
  locale: string,
): string {
  return companyFileName(orgName, sheet, locale);
}

/** Собирает шаблон импорта. Возвращает содержимое xlsx. */
export async function buildTemplateWorkbook(
  locale: Locale,
  suggestions: TemplateSuggestions = {},
  /**
   * Какие направления положить в файл. По умолчанию все. Отдельный файл на
   * направление нужен тем, кто заполняет по очереди: сначала люди, потом машины
   * — и во втором файле водители уже подсказываются списком.
   */
  only?: TemplateSheetKey[],
  /** Выгрузка: строки, уже заведённые в системе. Пусто — чистый шаблон. */
  data: TemplateRows = {},
  /**
   * Название фирмы. Идёт в свойства файла и в шапку справки: один офис нередко
   * ведёт две фирмы, и без подписи внутри файла перепутать их — вопрос дня.
   */
  orgName = "",
): Promise<Buffer> {
  const sheets = only?.length
    ? TEMPLATE_SHEETS.filter((s) => only.includes(s.key))
    : TEMPLATE_SHEETS;
  const thisYear = new Date().getFullYear();
  const merge = (base: string[], own: string[] = []) =>
    [...new Set([...base, ...own].map((v) => v.trim()).filter(Boolean))].sort((a, b) =>
      a.localeCompare(b, locale),
    );
  const lists: TemplateSuggestions = {
    ...suggestions,
    makes: merge(BASE_MAKES, suggestions.makes),
    models: merge(BASE_MODELS, suggestions.models),
    years:
      suggestions.years ??
      Array.from({ length: YEARS_BACK + 1 }, (_, i) => String(thisYear - i)),
  };
  const wb = new ExcelJS.Workbook();
  wb.creator = "KEPwise";
  // Свойства файла: Excel показывает их в «Сведениях», а поиск в проводнике
  // ищет по ним. Название фирмы здесь — второй ответ на «чей это файл», после
  // имени и шапки справки.
  if (orgName) {
    wb.title = orgName;
    wb.company = orgName;
  }
  wb.created = new Date();


  for (const sheet of sheets) {
    const ws = wb.addWorksheet(t(locale, sheet.titleKey), {
      views: [{ state: "frozen", ySplit: HEADER_ROW }],
    });

    // Значения списков — в скрытых колонках этого же листа (см. OPTIONS_COL).
    const ranges = new Map<string, string>();
    let nextOptionCol = OPTIONS_COL;
    const rangeFor = (options: TemplateOption[]): string => {
      const labels = options.map((o) => (o.labelKey ? t(locale, o.labelKey) : o.value));
      const cacheKey = labels.join(" ");
      const cached = ranges.get(cacheKey);
      if (cached) return cached;
      const at = nextOptionCol++;
      const letter = colLetter(at);
      labels.forEach((label, i) => {
        ws.getCell(i + 1, at).value = label;
      });
      ws.getColumn(at).hidden = true;
      const range = `$${letter}$1:$${letter}$${labels.length}`;
      ranges.set(cacheKey, range);
      return range;
    };

    sheet.columns.forEach((col, i) => {
      const at = i + 1;
      ws.getColumn(at).width = col.width;
      if (col.hidden) {
        // Служебная колонка: клиент её не видит и не правит, проверок ей не надо.
        ws.getColumn(at).hidden = true;
        ws.getCell(1, at).value = col.key;
        ws.getCell(HEADER_ROW, at).value = t(locale, col.labelKey);
        return;
      }
      // Строка 1 — технические ключи, скрыта от клиента.
      ws.getCell(1, at).value = col.key;
      const label = t(locale, col.labelKey);
      ws.getCell(HEADER_ROW, at).value = col.required ? `${label} *` : label;

      // Диапазоном, а не по ячейкам: поячеечную запись exceljs схлопывает
      // сортировкой адресов КАК СТРОК («H10» раньше «H3»), из-за чего в файл
      // уходят два пересекающихся диапазона, и Excel предлагает «починить».
      const letter = colLetter(at);
      const range = `${letter}${FIRST_DATA_ROW}:${letter}${FIRST_DATA_ROW + DATA_ROWS - 1}`;
      const validate = (v: ExcelJS.DataValidation) =>
        (ws as unknown as SheetWithValidations).dataValidations.add(range, v);

      const options = optionsOf(col);
      const hints = col.suggest ? (lists[col.suggest] ?? []) : [];
      if (options.length) {
        // Закрытый перечень: ошибку показываем, иначе клиент впишет «Диезель».
        validate({
          type: "list",
          allowBlank: true,
          showErrorMessage: true,
          errorStyle: "stop",
          formulae: [rangeFor(options)],
        });
      } else if (hints.length) {
        // Подсказка: список предлагает, но своё значение вписать можно.
        validate({
          type: "list",
          allowBlank: true,
          showErrorMessage: false,
          formulae: [rangeFor(hints.map((value) => ({ value })))],
        });
      }

      if (col.type === "date") {
        // Проверка «это дата» заодно включает выбор из календаря в Excel Web
        // и на планшете; на десктопе календаря нет — это ограничение Excel.
        validate({
          type: "date",
          operator: "between",
          allowBlank: true,
          showErrorMessage: true,
          formulae: [new Date(Date.UTC(1900, 0, 1)), new Date(Date.UTC(2100, 0, 1))],
        });
        ws.getColumn(at).numFmt = DATE_FORMAT;
      } else if (col.type === "text") {
        // Текстовый формат спасает значения, которые Excel иначе испортит сам:
        // длинный номер карты станет «7,08E+08», а у «01234» пропадёт ноль.
        ws.getColumn(at).numFmt = "@";
      }
    });

    // Выгрузка: то, что система уже знает, — человеку остаётся дозаполнить.
    (data[sheet.key] ?? []).forEach((record, rowIndex) => {
      sheet.columns.forEach((col, i) => {
        const raw = record[col.key];
        if (raw == null || raw === "") return;
        const options = optionsOf(col);
        // Перечисления и галочки пишем подписью, а не кодом: файл должен
        // читаться человеком и совпадать со значениями выпадающего списка.
        const option = options.find((o) => o.value === String(raw));
        const label = option ? (option.labelKey ? t(locale, option.labelKey) : option.value) : null;
        ws.getCell(FIRST_DATA_ROW + rowIndex, i + 1).value =
          label ?? (typeof raw === "number" ? raw : String(raw));
      });
    });

    const header = ws.getRow(HEADER_ROW);
    header.font = { bold: true, color: { argb: "FFFFFFFF" } };
    header.fill = { type: "pattern", pattern: "solid", fgColor: { argb: BRAND_NAVY } };
    // Перенос по словам: подписи вроде «Sozialversicherungsnr.
    // (Rentenversicherungsnr.)» шире колонки и без переноса просто обрезаются.
    header.alignment = { vertical: "middle", wrapText: true };
    header.height = 32;
    header.border = { bottom: { style: "medium", color: { argb: BRAND_BLUE } } };
    ws.properties.tabColor = { argb: BRAND_BLUE };
    ws.getRow(1).hidden = true;
    // Фильтр по всему полю данных, а не по одной строке шапки: диапазон из
    // единственной строки чужие редакторы читают как порчу.
    ws.autoFilter = {
      from: { row: HEADER_ROW, column: 1 },
      to: { row: HEADER_ROW + DATA_ROWS, column: sheet.columns.length },
    };
  }

  // Справка читается как документ: без сетки, со знаком в шапке.
  const help = wb.addWorksheet(t(locale, "tplHelp"), {
    views: [{ showGridLines: false }],
  });
  help.properties.tabColor = { argb: BRAND_NAVY };
  help.getColumn(1).width = 110;
  help.getRow(1).height = 46;
  help.addImage(wb.addImage({ base64: KEPWISE_LOGO_PNG, extension: "png" }), {
    tl: { col: 0.35, row: 0.4 },
    ext: KEPWISE_LOGO_SIZE,
  });
  // Название фирмы — прямо под знаком, крупно. Человек открывает файл и сразу
  // видит, чей он, не заглядывая в имя и не вспоминая, откуда скачал.
  if (orgName) {
    const who = help.getCell(2, 1);
    who.value = orgName;
    who.font = { bold: true, size: 12, color: { argb: BRAND_BLUE } };
  }
  const title = help.getCell(3, 1);
  title.value = t(locale, "tplHelpIntro");
  title.font = { bold: true, size: 14, color: { argb: BRAND_NAVY } };
  // Порядок заполнения — первым пунктом: без него водителей и машин ещё нет в
  // выпадающих списках следующего файла.
  ([
    "tplHelpRow0",
    "tplHelpRow1",
    "tplHelpRow2",
    "tplHelpRow3",
    "tplHelpRow4",
    "tplHelpRow5",
    "tplHelpRow6",
  ] as const).forEach(
    (key, i) => {
      const cell = help.getCell(5 + i, 1);
      cell.value = `•  ${t(locale, key)}`;
      cell.alignment = { wrapText: true, vertical: "top" };
      cell.font = { color: { argb: "FF334155" } };
      help.getRow(5 + i).height = 20;
    },
  );

  // Служебный лист: только подпись файла, версия и соответствие имён листов.
  // Состояние — обычное `hidden`: `veryHidden` знает только Excel, а Google
  // Sheets на таком листе спотыкался при загрузке. Клиент теперь может его
  // показать, но сломать нечего: разбор переживает и потерю маркера.
  const marker = wb.addWorksheet(MARKER_SHEET, { state: "hidden" });
  marker.getRow(1).values = [TEMPLATE_MAGIC, TEMPLATE_VERSION, locale];
  sheets.forEach((sheet, idx) => {
    marker.getRow(2 + idx).values = [sheet.key, t(locale, sheet.titleKey)];
  });

  const buf = await wb.xlsx.writeBuffer();
  return Buffer.from(buf);
}
