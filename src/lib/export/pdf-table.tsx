// src/lib/export/pdf-table.tsx — табличная выгрузка в PDF (заявка 02.10).
//
// Тот же набор листов, что уходит в Excel, — только для чтения и печати: A4
// альбомный (широкая таблица — A3, см. tableLayout), шапка «Что · Фирма · Дата», строка заголовков повторяется на каждой
// странице, «Seite N / M» внизу. Шрифты — Noto из отчётов: встроенные шрифты PDF
// не знают кириллицы и диакритики ro/tr/pl.
import React from "react";
import { Document, Page, StyleSheet, Text, View, renderToBuffer } from "@react-pdf/renderer";
import { REPORT_FONT_STACK, prepareReportFonts } from "@/lib/reports/render/fonts";
import type { Cell, SheetSpec } from "./workbook";

/** Ячейка с тоном — для листов, где цвет несёт смысл (Tourenplanung: отсутствует). */
export type PdfCell = Cell | { text: string; tone?: "alert"; strike?: boolean; bold?: boolean };
export type PdfSheet = Omit<SheetSpec, "rows"> & {
  rows: PdfCell[][];
  /** Строка-пометка над таблицей (пометка провайдера, период). */
  note?: string;
  /**
   * Блоки (02.11, «Отпуска и отсутствия»): вместо одной таблицы — заголовок блока,
   * строка-итог и своя таблица с теми же `headers` под каждым. `rows` тогда не рисуются.
   */
  groups?: PdfGroup[];
};
export type PdfGroup = { title: string; summary?: string; rows: PdfCell[][] };

/**
 * Блок до стольких строк не рвётся между страницами; больше — переносится, а его заголовок
 * на следующей странице НЕ повторяется. Число одно на рендер и на сборщиков блоков
 * (передачи машин режут длинную машину на куски по нему), иначе они разъедутся.
 */
export const PDF_UNBROKEN_ROWS = 12;

/**
 * Лист длиннее стольких строк режется на несколько `<Page>` («куски»). Причина: react-pdf на каждом
 * переносе страницы заново раскладывает ВЕСЬ остаток содержимого (дважды: splitPage → relayoutPage),
 * то есть цена = строки × страницы, время растёт квадратом. Куски раскладываются независимо.
 * Замер 12.11 (vitest, node, этот Mac; плоская / блоки по 8 строк), секунды:
 * 1000 строк — без нарезки 6,6 / 14,1, при N=300 2,2 / 4,7, при N=150 2,0 / 3,0;
 * 3000 строк — без нарезки 51,9 / 132,2, при N=300 7,0 / 14,3, при N=150 4,8 / 8,1 (при N=100 не лучше).
 * Цена нарезки видна читателю: каждый кусок начинается с новой страницы, так что в длинной таблице
 * раз в N строк последняя страница куска неполная. Выбрано 300, а не 150: лист до 300 строк остаётся ровно таким,
 * как был, длинный рвётся раз в 8–10 страниц (при 150 — раз в ~4), а по скорости 300 почти не хуже там, где важно.
 */
export const PDF_SHEET_CHUNK_ROWS = 300;

const A4_W = 841.89; // альбомный
const A3_W = 1190.55; // альбомный — для таблиц, которым A4 тесен
const MARGIN_X = 28;
/** Поля ячейки слева и справа (paddingHorizontal 3 × 2). */
const CELL_PAD = 6;
const BASE_FONT = 7.5;
const MIN_FONT = 5.5;
/** Средняя ширина знака шрифта отчётов в долях кегля — с запасом на цифры и заглавные. */
const CHAR_EM = 0.56;
const C = { ink: "#0f172a", muted: "#5b6478", accent: "#2563eb", rule: "#e3e8f0", stripe: "#f6f8fb", alert: "#e53935" };

const s = StyleSheet.create({
  page: { fontFamily: REPORT_FONT_STACK, fontSize: 8, color: C.ink, paddingTop: 26, paddingBottom: 40, paddingHorizontal: MARGIN_X },
  head: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-end", marginBottom: 8, borderBottomWidth: 1.5, borderBottomColor: C.accent, paddingBottom: 5 },
  title: { fontSize: 13, fontWeight: 700 },
  meta: { fontSize: 8, color: C.muted, textAlign: "right" },
  sheetTitle: { fontSize: 10, fontWeight: 700, marginTop: 4, marginBottom: 4 },
  note: { fontSize: 7.5, color: C.muted, marginBottom: 4 },
  group: { marginTop: 8, borderWidth: 0.75, borderColor: C.rule, borderRadius: 4, padding: 6 },
  groupTitle: { fontSize: 10, fontWeight: 700, marginBottom: 1 },
  groupSummary: { fontSize: 7.5, color: C.muted, marginBottom: 4 },
  thead: { flexDirection: "row", backgroundColor: "#eef2f7", borderBottomWidth: 0.75, borderBottomColor: C.rule },
  th: { fontSize: 7, fontWeight: 700, color: C.muted, paddingVertical: 4, paddingHorizontal: 3 },
  tr: { flexDirection: "row", borderBottomWidth: 0.5, borderBottomColor: C.rule },
  td: { fontSize: 7.5, paddingVertical: 2.5, paddingHorizontal: 3, lineHeight: 1.3 },
  footer: { position: "absolute", left: MARGIN_X, right: MARGIN_X, bottom: 18, flexDirection: "row", justifyContent: "space-between", fontSize: 7, color: C.muted },
});

function cellText(c: PdfCell): string {
  if (c === null || c === undefined) return "";
  if (typeof c === "object") return c.text;
  return String(c);
}

/** Самое длинное «слово» в тексте: его нельзя перенести, значит колонка не может быть уже. */
function longestWord(text: string): number {
  let max = 0;
  for (const word of text.split(/\s+/)) max = Math.max(max, word.length);
  return max;
}

export type TableLayout = { size: "A4" | "A3"; font: number; widths: number[] };

/**
 * Лист, кегль и ширины колонок под таблицу.
 *
 * До 11.11 ширины делились только по длине содержимого. В широком отчёте («Reparaturen»,
 * 22 колонки) колонка выходила уже своего слова — «Abgeschlossen», «2026-10-02»,
 * «Berlin-Spandau» не переносятся и вылезали в соседнюю: текст читался наложенным. Теперь у
 * колонки есть нижняя граница — её самое длинное слово; не помещаются все на A4 — лист A3
 * (при печати он ужимается до A4 целиком), не помещаются и там — уменьшаем кегль до MIN_FONT.
 * Остаток ширины делится по длине содержимого, как раньше: длинный текст переносится в ячейке.
 * `inset` — сколько ширины съедает рамка блока (листы с группами).
 */
export function tableLayout(headers: string[], rows: PdfCell[][], inset = 0): TableLayout {
  const cols = headers.map((h, i) => {
    let need = longestWord(h);
    let want = Math.min(h.length, 18);
    for (const r of rows.slice(0, 200)) {
      const text = cellText(r[i]);
      need = Math.max(need, longestWord(text));
      want = Math.max(want, Math.min(text.length, 48));
    }
    need = Math.min(Math.max(need, 3), 26);
    return { need, want: Math.max(want, need, 4) };
  });
  for (const [size, pageW] of [["A4", A4_W], ["A3", A3_W]] as const) {
    const total = pageW - 2 * MARGIN_X - inset;
    const min = cols.map((c) => c.need * CHAR_EM * BASE_FONT + CELL_PAD);
    const minSum = min.reduce((a, b) => a + b, 0);
    if (minSum > total) continue;
    const slack = cols.map((c) => c.want - c.need);
    const slackSum = slack.reduce((a, b) => a + b, 0);
    const extra = total - minSum;
    return { size, font: BASE_FONT, widths: min.map((w, i) => w + (slackSum ? (extra * slack[i]) / slackSum : extra / min.length)) };
  }
  const total = A3_W - 2 * MARGIN_X - inset;
  const chars = cols.reduce((a, c) => a + c.need, 0) || 1;
  const font = Math.min(BASE_FONT, Math.max(MIN_FONT, (total - CELL_PAD * cols.length) / (chars * CHAR_EM)));
  const min = cols.map((c) => c.need * CHAR_EM * font + CELL_PAD);
  const sum = min.reduce((a, b) => a + b, 0) || 1;
  return { size: "A3", font, widths: min.map((w) => (w / sum) * total) };
}

function Rows({ headers, rows, layout }: { headers: string[]; rows: PdfCell[][]; layout: TableLayout }) {
  return (
    <>
      {rows.map((row, ri) => (
        <View key={ri} style={[s.tr, ri % 2 === 1 ? { backgroundColor: C.stripe } : {}]} wrap={false}>
          {headers.map((_, ci) => {
            const c = row[ci];
            const rich = c !== null && typeof c === "object" ? c : null;
            return (
              // Ячейка обрезает своё содержимое: если слово всё же шире колонки (кегль упёрся
              // в нижнюю границу), оно не ляжет поверх соседней.
              <View key={ci} style={[{ width: layout.widths[ci], overflow: "hidden" }, rich?.tone === "alert" ? { backgroundColor: C.alert } : {}]}>
                <Text
                  style={[
                    s.td,
                    { fontSize: layout.font },
                    rich?.tone === "alert" ? { color: "#ffffff" } : {},
                    rich?.strike ? { textDecoration: "line-through" } : {},
                    rich?.bold ? { fontWeight: 700 } : {},
                  ]}
                >
                  {cellText(c)}
                </Text>
              </View>
            );
          })}
        </View>
      ))}
    </>
  );
}

function Head({ headers, layout, fixed }: { headers: string[]; layout: TableLayout; fixed?: boolean }) {
  return (
    <View style={s.thead} fixed={fixed}>
      {headers.map((h, i) => (
        <View key={i} style={{ width: layout.widths[i], overflow: "hidden" }}>
          <Text style={[s.th, { fontSize: layout.font - 0.5 }]}>{h}</Text>
        </View>
      ))}
    </View>
  );
}

/** Рамка блока съедает часть ширины листа: поля 6 и линия 0,75 с каждой стороны. */
const GROUP_INSET = 2 * 6 + 2 * 0.75;

/** Раскладка листа: у листа с блоками ширины одни на все блоки, чтобы колонки не «гуляли». */
function sheetLayout(sheet: PdfSheet): TableLayout {
  return sheet.groups
    ? tableLayout(sheet.headers, sheet.groups.flatMap((g) => g.rows), GROUP_INSET)
    : tableLayout(sheet.headers, sheet.rows);
}

function SheetTable({ sheet, layout }: { sheet: PdfSheet; layout: TableLayout }) {
  if (sheet.groups) {
    return (
      <View>
        {sheet.groups.map((g, gi) => (
          // Небольшой блок не рвём между страницами; длинный переносится, заголовок тянет
          // за собой хотя бы начало таблицы.
          <View key={gi} style={s.group} wrap={g.rows.length > PDF_UNBROKEN_ROWS}>
            <View minPresenceAhead={40}>
              <Text style={s.groupTitle}>{g.title}</Text>
              {g.summary ? <Text style={s.groupSummary}>{g.summary}</Text> : null}
              <Head headers={sheet.headers} layout={layout} />
            </View>
            <Rows headers={sheet.headers} rows={g.rows} layout={layout} />
          </View>
        ))}
      </View>
    );
  }
  return (
    <View>
      <Head headers={sheet.headers} layout={layout} fixed />
      <Rows headers={sheet.headers} rows={sheet.rows} layout={layout} />
    </View>
  );
}

export type SheetChunk = { sheet: PdfSheet; first: boolean };

/**
 * Режет лист на куски по `max` строк. Не длиннее `max` — один кусок, сам лист (дерево как раньше).
 * Плоский лист — куски по `max` строк; лист с блоками — куски из ЦЕЛЫХ блоков (блок между кусками
 * не рвётся, блок больше `max` — кусок сам по себе). Название листа и `note` — только у первого куска.
 */
export function splitSheet(sheet: PdfSheet, max: number = PDF_SHEET_CHUNK_ROWS): SheetChunk[] {
  const total = sheet.groups ? sheet.groups.reduce((a, g) => a + g.rows.length, 0) : sheet.rows.length;
  if (total <= max) return [{ sheet, first: true }];
  const rest = (part: Partial<PdfSheet>): PdfSheet => ({ ...sheet, note: undefined, ...part });
  const parts: PdfSheet[] = [];
  if (sheet.groups) {
    let cur: PdfGroup[] = [];
    let n = 0;
    for (const g of sheet.groups) {
      if (cur.length && n + g.rows.length > max) {
        parts.push(rest({ groups: cur }));
        cur = [];
        n = 0;
      }
      cur.push(g);
      n += g.rows.length;
      if (n >= max) {
        parts.push(rest({ groups: cur }));
        cur = [];
        n = 0;
      }
    }
    if (cur.length) parts.push(rest({ groups: cur }));
  } else {
    for (let i = 0; i < sheet.rows.length; i += max) parts.push(rest({ rows: sheet.rows.slice(i, i + max) }));
  }
  return parts.map((p, i) => ({ sheet: i === 0 ? { ...p, note: sheet.note } : p, first: i === 0 }));
}

export type SheetsPdfInput = {
  /** «Что» — на языке документа. */
  title: string;
  /** «Компания · Депо». */
  company: string;
  /** «02.10.2026» или период «01.01.2026–02.10.2026». */
  when: string;
  sheets: PdfSheet[];
  /** «Seite {page} von {total}» на языке документа. */
  pageLabel: (page: number, total: number) => string;
};

export async function buildSheetsPdf(input: SheetsPdfInput): Promise<Buffer> {
  await prepareReportFonts();
  const doc = (
    <Document title={`${input.title} – ${input.company}`} creator="KEPwise" producer="KEPwise">
      {input.sheets.flatMap((sheet, i) => {
        // Раскладка — одна на весь лист, чтобы колонки не «прыгали» между кусками.
        const layout = sheetLayout(sheet);
        return splitSheet(sheet).map((chunk, ci) => (
          <Page key={`${i}-${ci}`} size={layout.size} orientation="landscape" style={s.page}>
            <View style={s.head} fixed>
              <Text style={s.title}>{input.title}</Text>
              <Text style={s.meta}>
                {input.company} · {input.when}
              </Text>
            </View>
            {chunk.first && input.sheets.length > 1 && <Text style={s.sheetTitle}>{sheet.sheetName}</Text>}
            {chunk.sheet.note ? <Text style={s.note}>{chunk.sheet.note}</Text> : null}
            <SheetTable sheet={chunk.sheet} layout={layout} />
            {/* Узел с render — без lineHeight: react-pdf 4.9 иначе выбрасывает текст (см. render/pdf.tsx). */}
            <View style={s.footer} fixed>
              <Text>KEPwise</Text>
              <Text render={({ pageNumber, totalPages }) => input.pageLabel(pageNumber, totalPages)} />
            </View>
          </Page>
        ));
      })}
    </Document>
  );
  return renderToBuffer(doc);
}

export function pdfResponse(buffer: Buffer, disposition: string): Response {
  return new Response(new Uint8Array(buffer), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": disposition,
      // Как у Excel: данные фирмы не кэшируются, повторное скачивание доходит до журнала.
      "Cache-Control": "private, no-store",
    },
  });
}
