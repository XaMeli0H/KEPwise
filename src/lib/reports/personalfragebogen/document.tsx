// src/lib/reports/personalfragebogen/document.tsx — лист Personalfragebogen.
//
// ПОЧЕМУ СВОЙ ДОКУМЕНТ. Общий рендерер отчётов (render/pdf.tsx) собирает досье:
// обложка, плитки, оглавление, разделы на отдельных страницах. Здесь нужен один
// спокойный лист для Lohnbüro (решение владельца 01.10): имя крупно, под ним
// разделы «подпись над значением» в две колонки — как карточка сотрудника в
// приложении. Общее берём: шрифты (Noto Sans — умлауты и ro/pl-диакритика).
//
// Вид: поля ~18 мм, два начертания, один акцент (приглушённый тёмно-синий) на
// заголовках разделов, всё остальное — оттенки серого: лист печатают на ч/б
// принтере. Ни рамок, ни заливок. Нет значения — приглушённое «—»: бухгалтер
// видит, о чём спросить. Раздел не рвётся между страницами; на второй странице
// тонкая шапка «Firma · Name · Seite n/N».
//
// Тексты — немецкие константы (лист читает Lohnbüro), не ключи словаря.
// Только React: все строки приходят готовыми из fields.ts.
import React from "react";
import { Document, Page, StyleSheet, Text, View, renderToBuffer, type DocumentProps } from "@react-pdf/renderer";
import { REPORT_FONT_STACK, prepareReportFonts } from "@/lib/reports/render/fonts";
import type { PfbRow, PfbSection, PfbSheet } from "./fields";

const MM = 72 / 25.4;
const MARGIN = 18 * MM;
const C = {
  ink: "#111827",
  soft: "#374151",
  muted: "#6b7280",
  faint: "#9ca3af",
  rule: "#d9dde4",
  accent: "#27476e",
};
const TNUM = ["tnum"];

export const PFB_TITLE = "Personalfragebogen";
export const PFB_SUBTITLE = "Angaben für die Lohnbuchhaltung";
const MISSING_LABEL = "Fehlende Angaben:";
const AGENCY_NOTE = "Leiharbeitnehmer – die Lohnabrechnung erfolgt über den Verleiher.";
const CONFIDENTIAL = "vertraulich – enthält personenbezogene Daten";
const EMPTY = "—";

const s = StyleSheet.create({
  page: {
    fontFamily: REPORT_FONT_STACK,
    fontSize: 10,
    color: C.ink,
    paddingTop: MARGIN,
    paddingBottom: MARGIN + 10,
    paddingHorizontal: MARGIN,
  },
  topRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start" },
  topText: { fontSize: 8, color: C.muted, lineHeight: 1.3 },
  overline: { fontSize: 7.5, color: C.muted, letterSpacing: 1, marginTop: 20, lineHeight: 1.3 },
  name: { fontSize: 20, fontWeight: 700, color: C.ink, marginTop: 4, lineHeight: 1.2, letterSpacing: -0.2 },
  subline: { fontSize: 9, color: C.muted, marginTop: 4, lineHeight: 1.35 },
  // Пометка, а не тревога (решение владельца): мелко и серым.
  notice: { fontSize: 8, color: C.muted, marginTop: 10, lineHeight: 1.4 },
  noticeLabel: { color: C.soft },
  section: { marginTop: 17 },
  sectionTitle: { fontSize: 7.5, fontWeight: 700, color: C.accent, letterSpacing: 1.2, lineHeight: 1.3 },
  hairline: { height: 0.5, backgroundColor: C.rule, marginTop: 4, marginBottom: 8 },
  grid: { flexDirection: "row", flexWrap: "wrap" },
  // Половина ширины с тем же правым отступом, что у клетки: колонки половинок
  // стоят ровно над колонками полных разделов.
  half: { width: "50%", paddingRight: 14 },
  cell: { width: "50%", paddingRight: 14, marginBottom: 8 },
  label: { fontSize: 7.5, color: C.muted, lineHeight: 1.3 },
  value: { fontSize: 10, color: C.ink, marginTop: 1.5, lineHeight: 1.3 },
  valueEmpty: { fontSize: 10, color: C.faint, marginTop: 1.5, lineHeight: 1.3 },
  // Узлы с render — без lineHeight: react-pdf 4.x выбрасывает такой текст при
  // раскладке (та же находка, что в render/pdf.tsx).
  pageHeader: {
    position: "absolute",
    top: MARGIN - 22,
    left: MARGIN,
    right: MARGIN,
    fontSize: 7.5,
    color: C.faint,
  },
  footer: {
    position: "absolute",
    bottom: MARGIN - 6,
    left: MARGIN,
    right: MARGIN,
    flexDirection: "row",
    justifyContent: "space-between",
    fontSize: 7,
    color: C.faint,
  },
});

function Cell({ row, full }: { row: PfbRow; full?: boolean }) {
  const tnum = row.tabular ? { fontFeatureSettings: TNUM } : null;
  return (
    <View style={full ? [s.cell, { width: "100%" }] : s.cell}>
      <Text style={s.label}>{row.label}</Text>
      {row.value ? (
        <Text style={tnum ? [s.value, tnum] : s.value}>{row.value}</Text>
      ) : (
        <Text style={s.valueEmpty}>{EMPTY}</Text>
      )}
    </View>
  );
}

function SectionBody({ section, full }: { section: PfbSection; full?: boolean }) {
  return (
    <>
      <Text style={s.sectionTitle}>{section.title.toUpperCase()}</Text>
      <View style={s.hairline} />
      <View style={s.grid}>
        {section.rows.map((row) => (
          <Cell key={row.label} row={row} full={full} />
        ))}
      </View>
    </>
  );
}

/** Разделы подряд; соседние `half` встают в одну строку двумя колонками. */
function groupSections(sections: PfbSection[]): PfbSection[][] {
  const out: PfbSection[][] = [];
  for (const sec of sections) {
    const last = out[out.length - 1];
    if (sec.half && last && last.length === 1 && last[0].half) last.push(sec);
    else out.push([sec]);
  }
  return out;
}

function SectionGroup({ group }: { group: PfbSection[] }) {
  // Раздел целиком на одной странице: «Steuer-ID» на одной, а «IBAN» на другой
  // читаются как два разных документа.
  if (group.length === 1 && !group[0].half) {
    return (
      <View style={s.section} wrap={false}>
        <SectionBody section={group[0]} />
      </View>
    );
  }
  return (
    <View style={[s.section, { flexDirection: "row" }]} wrap={false}>
      {group.map((sec, i) => (
        // У правой половины отступа справа нет: её линия кончается там же,
        // где линии полных разделов.
        <View key={sec.title} style={i === 0 ? s.half : [s.half, { paddingRight: 0 }]}>
          <SectionBody section={sec} full />
        </View>
      ))}
    </View>
  );
}

export function PersonalfragebogenPdf({ sheet, createdOn }: { sheet: PfbSheet; createdOn: string }) {
  const slim = [sheet.company, sheet.name].filter(Boolean).join(" · ");
  return (
    <Document title={`${PFB_TITLE} – ${sheet.name}`} author="KEPwise" creator="KEPwise" producer="KEPwise" language="de">
      <Page size="A4" style={s.page} wrap>
        {/* Тонкая шапка — со второй страницы: на первой всё это уже крупно. */}
        <Text
          style={s.pageHeader}
          fixed
          render={({ pageNumber, totalPages }) =>
            pageNumber > 1 ? `${slim} · Seite ${pageNumber}/${totalPages}` : ""
          }
        />
        <View style={s.topRow}>
          {/* Без юр. имени — «Firma: —», а не пустое место: работодатель
              обязан быть виден, и его отсутствие — тоже. */}
          <Text style={[s.topText, { maxWidth: "70%" }]}>
            {sheet.company ?? <Text style={{ color: C.faint }}>Firma: {EMPTY}</Text>}
          </Text>
          <Text style={s.topText}>Stand: {createdOn}</Text>
        </View>
        <Text style={s.overline}>
          {PFB_TITLE.toUpperCase()} · {PFB_SUBTITLE}
        </Text>
        <Text style={s.name}>{sheet.name}</Text>
        {sheet.subline ? <Text style={s.subline}>{sheet.subline}</Text> : null}
        {sheet.agency ? (
          <Text style={s.notice}>{AGENCY_NOTE}</Text>
        ) : sheet.missing.length ? (
          <Text style={s.notice}>
            <Text style={s.noticeLabel}>{MISSING_LABEL}</Text> {sheet.missing.join(", ")}
          </Text>
        ) : null}
        {groupSections(sheet.sections).map((group) => (
          <SectionGroup key={group[0].title} group={group} />
        ))}
        <View style={s.footer} fixed>
          <Text>
            Erstellt mit KEPwise am {createdOn} · {CONFIDENTIAL}
          </Text>
          <Text
            style={{ fontFeatureSettings: TNUM }}
            render={({ pageNumber, totalPages }) => `Seite ${pageNumber}/${totalPages}`}
          />
        </View>
      </Page>
    </Document>
  );
}

/** Лист → PDF. Шрифты — до рендера: без Noto Sans нет умлаутов. */
export async function renderPersonalfragebogen(data: { sheet: PfbSheet; createdOn: string }): Promise<Buffer> {
  await prepareReportFonts();
  const element = React.createElement(PersonalfragebogenPdf, data) as React.ReactElement<DocumentProps>;
  return renderToBuffer(element);
}
