// src/lib/tourenplanung/courier-month-pdf.tsx — PDF месячного листа курьеров FLEX.
//
// A4 альбомом, фиксированные ширины: колонка имён 38 мм, остальное делится поровну
// на дни месяца. Общий `pdf-table` не годится — там ширина пропорциональна тексту,
// а здесь «6405+» должен стоять в одну строку в каждой из 31 равных колонок.
// Имя — до двух строк: в одну «Alexandru-Constantin Munteanu» терял фамилию, и пятеро
// «Papadopoulos-Müller, …» выходили одной и той же строкой. Строка таблицы растёт вместе
// с именем, заливка клеток — на всю её высоту.
// Шрифты — Noto из отчётов (ä/ö/ü/ß и буквы ro/tr/pl). Заметок в PDF нет.
import React from "react";
import { Document, Page, StyleSheet, Text, View, renderToBuffer } from "@react-pdf/renderer";
import { tFormat } from "@/lib/i18n/messages";
import { REPORT_FONT_STACK, prepareReportFonts } from "@/lib/reports/render/fonts";
import type { CourierMonth } from "./courier-month";
import { LEGEND_DE, LEGEND_GREY_DE, MONTH_COLORS, NO_COURIERS_DE, WEEKDAYS_DE, trackingLineDe } from "./courier-month-file";
import { weekday } from "./week";

const PAGE_W = 841.89; // A4 альбомный
const MARGIN_X = 28;
const CONTENT_W = PAGE_W - 2 * MARGIN_X;
const NAME_W = (38 / 25.4) * 72; // 38 мм
/**
 * Слово длиннее этого в колонку имён одной строкой не влезает (7 pt, ~101 pt ширины): ему
 * разрешаем перенос в любом месте, иначе оно уехало бы поверх клеток дней. Шрифт отчётов
 * переносы выключает целиком («VIN печатается как введён»), поэтому правило — своё, у имени.
 * Слова короче не рвём: фамилия уходит на вторую строку целиком.
 */
const LONG_WORD = 22;
const breakLongWord = (word: string): string[] => (Array.from(word).length > LONG_WORD ? Array.from(word) : [word]);
const C = { ink: "#0f172a", muted: "#5b6478", accent: "#2563eb", rule: "#cbd5e1", grey: `#${MONTH_COLORS.grey}`, unfilled: `#${MONTH_COLORS.unfilled}`, head: `#${MONTH_COLORS.head}` };

const s = StyleSheet.create({
  page: { fontFamily: REPORT_FONT_STACK, fontSize: 8, color: C.ink, paddingTop: 26, paddingBottom: 40, paddingHorizontal: MARGIN_X },
  head: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-end", marginBottom: 8, borderBottomWidth: 1.5, borderBottomColor: C.accent, paddingBottom: 5 },
  title: { fontSize: 13, fontWeight: 700 },
  meta: { fontSize: 8, color: C.muted, textAlign: "right" },
  note: { fontSize: 7.5, color: C.muted, marginBottom: 4 },
  row: { flexDirection: "row", borderBottomWidth: 0.5, borderBottomColor: C.rule, borderLeftWidth: 0.5, borderLeftColor: C.rule },
  // Рамка и заливка — у обёртки (она тянется на высоту строки), текст в ней — по центру.
  nameBox: { width: NAME_W, justifyContent: "center", paddingVertical: 3, paddingHorizontal: 3, borderRightWidth: 0.5, borderRightColor: C.rule },
  name: { fontSize: 7, maxLines: 2, textOverflow: "ellipsis" },
  cellBox: { justifyContent: "center", paddingVertical: 3.5, borderRightWidth: 0.5, borderRightColor: C.rule },
  cell: { fontSize: 6.5, textAlign: "center", maxLines: 1 },
  // Курсива у шрифта отчётов нет (только Regular и Bold) — строка-объяснение приглушена цветом.
  empty: { fontSize: 8, color: C.muted, paddingVertical: 6, paddingHorizontal: 3 },
  dayHead: { fontSize: 6.5, fontWeight: 700, textAlign: "center", paddingTop: 2.5, maxLines: 1 },
  dayWd: { fontSize: 5.5, color: C.muted, textAlign: "center", paddingBottom: 2, maxLines: 1 },
  legendTitle: { fontSize: 8, fontWeight: 700, marginTop: 10, marginBottom: 3 },
  legend: { flexDirection: "row", flexWrap: "wrap" },
  legendItem: { flexDirection: "row", width: "25%", paddingRight: 8, marginBottom: 2 },
  legendCode: { width: 30, fontSize: 7, fontWeight: 700, textAlign: "right", paddingRight: 5 },
  legendLabel: { flex: 1, fontSize: 7, color: C.ink },
  // Образец серого: стоит на месте кода, прижат к подписи, как и код.
  legendSwatchBox: { width: 30, paddingRight: 5, alignItems: "flex-end", justifyContent: "center" },
  legendSwatch: { width: 12, height: 7, backgroundColor: C.grey, borderWidth: 0.5, borderColor: C.rule },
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
  /** Пометки над таблицей, по строке на каждую (`exportFileNotes`). */
  notes?: string[];
}

export async function buildCourierMonthPdf(input: CourierMonthPdfInput): Promise<Buffer> {
  await prepareReportFonts();
  const { sheet } = input;
  // Целые сотые: сумма колонок не должна выйти за поля страницы из-за округления.
  const dayW = Math.floor(((CONTENT_W - NAME_W) / Math.max(sheet.days.length, 1)) * 100) / 100;
  const where = [input.company, input.location && input.location !== input.company ? input.location : ""].filter(Boolean).join(" · ");
  const tracking = trackingLineDe(sheet);

  const head = (
    <View style={[s.row, { backgroundColor: C.head, borderTopWidth: 0.5, borderTopColor: C.rule }]} fixed>
      <View style={{ width: NAME_W, borderRightWidth: 0.5, borderRightColor: C.rule }} />
      {sheet.days.map((d) => (
        <View key={d.date} style={{ width: dayW, borderRightWidth: 0.5, borderRightColor: C.rule, backgroundColor: d.workday ? C.head : C.grey }}>
          <Text style={s.dayHead}>{Number(d.date.slice(8, 10))}</Text>
          <Text style={s.dayWd}>{WEEKDAYS_DE[weekday(d.date)]}</Text>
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
        {/* С какого дня ведётся учёт — когда месяц начинается раньше: серое до него не «не работал». */}
        {tracking ? <Text style={s.note}>{tracking}</Text> : null}
        {(input.notes ?? []).map((note) => (
          <Text key={note} style={s.note}>{note}</Text>
        ))}
        {head}
        {sheet.rows.map((r) => (
          <View key={r.employee_id} style={s.row} wrap={false}>
            <View style={s.nameBox}>
              <Text style={s.name} hyphenationCallback={breakLongWord}>{r.name}</Text>
            </View>
            {r.cells.map((c, i) => {
              const bg = c.kind === "unfilled" ? C.unfilled : !sheet.days[i].workday || c.kind === "blank" ? C.grey : undefined;
              return (
                <View key={c.date} style={[s.cellBox, { width: dayW }, bg ? { backgroundColor: bg } : {}]}>
                  <Text style={s.cell}>{c.code}</Text>
                </View>
              );
            })}
          </View>
        ))}
        {/* Курьеров в месяце нет — строка-объяснение, а не таблица из одной шапки. */}
        {sheet.rows.length === 0 ? (
          <View style={[s.row, { borderRightWidth: 0.5, borderRightColor: C.rule }]}>
            <Text style={s.empty}>{NO_COURIERS_DE}</Text>
          </View>
        ) : null}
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
            <View style={s.legendItem}>
              <View style={s.legendSwatchBox}>
                <View style={s.legendSwatch} />
              </View>
              <Text style={s.legendLabel}>{LEGEND_GREY_DE}</Text>
            </View>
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
