// src/lib/tourenplanung/courier-month-pdf.tsx — PDF месячного листа курьеров FLEX.
//
// A4 альбомом, фиксированные ширины: колонка имён 38 мм, остальное делится поровну
// на дни месяца. Общий `pdf-table` не годится — там ширина пропорциональна тексту,
// а здесь «6405+» должен стоять в одну строку в каждой из 31 равных колонок.
// Шрифты — Noto из отчётов (ä/ö/ü/ß и буквы ro/tr/pl). Заметок в PDF нет.
import React from "react";
import { Document, Page, StyleSheet, Text, View, renderToBuffer } from "@react-pdf/renderer";
import { tFormat } from "@/lib/i18n/messages";
import { REPORT_FONT_STACK, prepareReportFonts } from "@/lib/reports/render/fonts";
import type { CourierMonth } from "./courier-month";
import { LEGEND_DE, MONTH_COLORS } from "./courier-month-file";
import { weekday } from "./week";

const PAGE_W = 841.89; // A4 альбомный
const MARGIN_X = 28;
const CONTENT_W = PAGE_W - 2 * MARGIN_X;
const NAME_W = (38 / 25.4) * 72; // 38 мм
const WEEKDAYS = ["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"];
const C = { ink: "#0f172a", muted: "#5b6478", accent: "#2563eb", rule: "#cbd5e1", grey: `#${MONTH_COLORS.grey}`, unfilled: `#${MONTH_COLORS.unfilled}`, head: `#${MONTH_COLORS.head}` };

const s = StyleSheet.create({
  page: { fontFamily: REPORT_FONT_STACK, fontSize: 8, color: C.ink, paddingTop: 26, paddingBottom: 40, paddingHorizontal: MARGIN_X },
  head: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-end", marginBottom: 8, borderBottomWidth: 1.5, borderBottomColor: C.accent, paddingBottom: 5 },
  title: { fontSize: 13, fontWeight: 700 },
  meta: { fontSize: 8, color: C.muted, textAlign: "right" },
  note: { fontSize: 7.5, color: C.muted, marginBottom: 4 },
  row: { flexDirection: "row", borderBottomWidth: 0.5, borderBottomColor: C.rule, borderLeftWidth: 0.5, borderLeftColor: C.rule },
  name: { fontSize: 7, paddingVertical: 3, paddingHorizontal: 3, maxLines: 1, textOverflow: "ellipsis", borderRightWidth: 0.5, borderRightColor: C.rule },
  cell: { fontSize: 6.5, paddingVertical: 3.5, textAlign: "center", maxLines: 1, borderRightWidth: 0.5, borderRightColor: C.rule },
  dayHead: { fontSize: 6.5, fontWeight: 700, textAlign: "center", paddingTop: 2.5, maxLines: 1 },
  dayWd: { fontSize: 5.5, color: C.muted, textAlign: "center", paddingBottom: 2, maxLines: 1 },
  legendTitle: { fontSize: 8, fontWeight: 700, marginTop: 10, marginBottom: 3 },
  legend: { flexDirection: "row", flexWrap: "wrap" },
  legendItem: { flexDirection: "row", width: "25%", paddingRight: 8, marginBottom: 2 },
  legendCode: { width: 30, fontSize: 7, fontWeight: 700, textAlign: "right", paddingRight: 5 },
  legendLabel: { flex: 1, fontSize: 7, color: C.ink },
  footer: { position: "absolute", left: MARGIN_X, right: MARGIN_X, bottom: 18, flexDirection: "row", justifyContent: "space-between", fontSize: 7, color: C.muted },
});

export interface CourierMonthPdfInput {
  /** «Kuriere FLEX · Oktober 2026». */
  title: string;
  company: string;
  location: string;
  /** «11.10.2026 14:30» в поясе фирмы. */
  stand: string;
  sheet: CourierMonth;
  /** Пометка над таблицей (наблюдатель платформы). */
  note?: string;
}

export async function buildCourierMonthPdf(input: CourierMonthPdfInput): Promise<Buffer> {
  await prepareReportFonts();
  const { sheet } = input;
  // Целые сотые: сумма колонок не должна выйти за поля страницы из-за округления.
  const dayW = Math.floor(((CONTENT_W - NAME_W) / Math.max(sheet.days.length, 1)) * 100) / 100;
  const where = [input.company, input.location && input.location !== input.company ? input.location : ""].filter(Boolean).join(" · ");

  const head = (
    <View style={[s.row, { backgroundColor: C.head, borderTopWidth: 0.5, borderTopColor: C.rule }]} fixed>
      <View style={{ width: NAME_W, borderRightWidth: 0.5, borderRightColor: C.rule }} />
      {sheet.days.map((d) => (
        <View key={d.date} style={{ width: dayW, borderRightWidth: 0.5, borderRightColor: C.rule, backgroundColor: d.workday ? C.head : C.grey }}>
          <Text style={s.dayHead}>{Number(d.date.slice(8, 10))}</Text>
          <Text style={s.dayWd}>{WEEKDAYS[weekday(d.date)]}</Text>
        </View>
      ))}
    </View>
  );

  const doc = (
    <Document title={`${input.title} – ${where}`} creator="KEPwise" producer="KEPwise">
      <Page size="A4" orientation="landscape" style={s.page}>
        <View style={s.head} fixed>
          <Text style={s.title}>{input.title}</Text>
          <Text style={s.meta}>
            {where} · Stand: {input.stand}
          </Text>
        </View>
        {input.note ? <Text style={s.note}>{input.note}</Text> : null}
        {head}
        {sheet.rows.map((r) => (
          <View key={r.employee_id} style={s.row} wrap={false}>
            <Text style={[s.name, { width: NAME_W }]}>{r.name}</Text>
            {r.cells.map((c, i) => {
              const bg = c.kind === "unfilled" ? C.unfilled : !sheet.days[i].workday || c.kind === "blank" ? C.grey : undefined;
              return (
                <Text key={c.date} style={[s.cell, { width: dayW }, bg ? { backgroundColor: bg } : {}]}>
                  {c.code}
                </Text>
              );
            })}
          </View>
        ))}
        {/* Не помещается под таблицей — переходит на следующую страницу целиком, а не сжимает таблицу. */}
        <View wrap={false}>
          <Text style={s.legendTitle}>Legende</Text>
          <View style={s.legend}>
            {[...LEGEND_DE, ...sheet.legend].map((l, i) => (
              <View key={i} style={s.legendItem}>
                <Text style={s.legendCode}>{l.code}</Text>
                <Text style={s.legendLabel}>{l.label}</Text>
              </View>
            ))}
          </View>
        </View>
        {/* Узел с render — без lineHeight: react-pdf 4.9 иначе выбрасывает текст (см. render/pdf.tsx). */}
        <View style={s.footer} fixed>
          <Text>KEPwise</Text>
          <Text render={({ pageNumber, totalPages }) => tFormat("de", "rptPageOf", { n: pageNumber, total: totalPages })} />
        </View>
      </Page>
    </Document>
  );
  return renderToBuffer(doc);
}
