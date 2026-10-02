// src/lib/export/pdf-table.tsx — табличная выгрузка в PDF (заявка 02.10).
//
// Тот же набор листов, что уходит в Excel, — только для чтения и печати: A4
// альбомный, шапка «Что · Фирма · Дата», строка заголовков повторяется на каждой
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
};

const PAGE_W = 841.89; // A4 альбомный
const MARGIN_X = 28;
const CONTENT_W = PAGE_W - 2 * MARGIN_X;
const C = { ink: "#0f172a", muted: "#5b6478", accent: "#2563eb", rule: "#e3e8f0", stripe: "#f6f8fb", alert: "#e53935" };

const s = StyleSheet.create({
  page: { fontFamily: REPORT_FONT_STACK, fontSize: 8, color: C.ink, paddingTop: 26, paddingBottom: 40, paddingHorizontal: MARGIN_X },
  head: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-end", marginBottom: 8, borderBottomWidth: 1.5, borderBottomColor: C.accent, paddingBottom: 5 },
  title: { fontSize: 13, fontWeight: 700 },
  meta: { fontSize: 8, color: C.muted, textAlign: "right" },
  sheetTitle: { fontSize: 10, fontWeight: 700, marginTop: 4, marginBottom: 4 },
  note: { fontSize: 7.5, color: C.muted, marginBottom: 4 },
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

/**
 * Ширины колонок по длине содержимого: заголовок и самая длинная ячейка (по
 * первым 200 строкам — хватает, чтобы почувствовать форму), с полом и потолком,
 * затем подгонка под ширину листа. Длинный текст переносится внутри ячейки.
 */
export function columnWidths(headers: string[], rows: PdfCell[][], total = CONTENT_W): number[] {
  const want = headers.map((h, i) => {
    let len = Math.min(h.length, 18);
    for (const r of rows.slice(0, 200)) len = Math.max(len, Math.min(cellText(r[i]).length, 48));
    return Math.max(len, 4);
  });
  const sum = want.reduce((a, b) => a + b, 0) || 1;
  return want.map((w) => (w / sum) * total);
}

function SheetTable({ sheet }: { sheet: PdfSheet }) {
  const widths = columnWidths(sheet.headers, sheet.rows);
  return (
    <View>
      <View style={s.thead} fixed>
        {sheet.headers.map((h, i) => (
          <Text key={i} style={[s.th, { width: widths[i] }]}>
            {h}
          </Text>
        ))}
      </View>
      {sheet.rows.map((row, ri) => (
        <View key={ri} style={[s.tr, ri % 2 === 1 ? { backgroundColor: C.stripe } : {}]} wrap={false}>
          {sheet.headers.map((_, ci) => {
            const c = row[ci];
            const rich = c !== null && typeof c === "object" ? c : null;
            return (
              <Text
                key={ci}
                style={[
                  s.td,
                  { width: widths[ci] },
                  rich?.tone === "alert" ? { backgroundColor: C.alert, color: "#ffffff" } : {},
                  rich?.strike ? { textDecoration: "line-through" } : {},
                  rich?.bold ? { fontWeight: 700 } : {},
                ]}
              >
                {cellText(c)}
              </Text>
            );
          })}
        </View>
      ))}
    </View>
  );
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
      {input.sheets.map((sheet, i) => (
        <Page key={i} size="A4" orientation="landscape" style={s.page}>
          <View style={s.head} fixed>
            <Text style={s.title}>{input.title}</Text>
            <Text style={s.meta}>
              {input.company} · {input.when}
            </Text>
          </View>
          {input.sheets.length > 1 && <Text style={s.sheetTitle}>{sheet.sheetName}</Text>}
          {sheet.note ? <Text style={s.note}>{sheet.note}</Text> : null}
          <SheetTable sheet={sheet} />
          {/* Узел с render — без lineHeight: react-pdf 4.9 иначе выбрасывает текст (см. render/pdf.tsx). */}
          <View style={s.footer} fixed>
            <Text>KEPwise</Text>
            <Text render={({ pageNumber, totalPages }) => input.pageLabel(pageNumber, totalPages)} />
          </View>
        </Page>
      ))}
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
