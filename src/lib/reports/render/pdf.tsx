// PDF из нейтрального документа отчёта (спек § 5.3). Документ отдают страховой или
// покупателю, поэтому вид — по макету, согласованному владельцем
// (.superpowers/sdd/2026-09-15-reports-hub-vehicle-dossier/pdf-design-notes.md).
// Рендерер про машину ничего не знает: только блоки документа и картинки по ключам.
import React from "react";
import { Document, Image, Link, Page, StyleSheet, Text, View, renderToBuffer } from "@react-pdf/renderer";
import {
  cellText, factRows, isImageCell,
  type ImageBlock, type ImageCell, type ImageMap, type ImageRef, type KeyValueBlock, type ReportBlock, type ReportDocument, type ReportSection,
  type SignLineBlock, type TableBlock, type TimelineBlock, type TimelineItem, type TimelineTone,
} from "@/lib/reports/document";
import { REPORT_FONT_STACK, REPORT_SYMBOLS, prepareReportFonts } from "./fonts";

const C = {
  ink: "#0f172a", inkSoft: "#334155", muted: "#5b6478", wise: "#64748b", accent: "#2563eb", alert: "#b91c1c",
  tileBorder: "#e3e8f0", footerRule: "#e8ecf3", rail: "#d7dde8", leader: "#b9c2d3", rowRule: "#eef1f6",
  badgeText: "#b45309", badgeBg: "#fbf0e0", placeholder: "#f1f5f9", sketchBg: "#f8fafc", white: "#ffffff",
};

const PAGE_W = 595.28;
const MARGIN_X = 42;
const CONTENT_W = PAGE_W - 2 * MARGIN_X;
const BODY = 9;
const TILE_GAP = 6;
const TILE_W = (CONTENT_W - 2 * TILE_GAP) / 3;
/** Высота к ширине, с которой подпись считается высокой: шире — обычная клетка. */
const TALL_SIGNATURE_RATIO = 0.6;
const DATE_W = 52;
const RAIL_W = 12;
const BODY_PAD = 6;
/** Ширина тела пункта хронологии — от неё считаются эскиз (34 %) и фото (22 %). */
const TIMELINE_BODY_W = CONTENT_W - DATE_W - RAIL_W - BODY_PAD;
const TNUM = ["tnum"];
/**
 * Межстрочный интервал задаётся у каждого текстового стиля, а не у Page: унаследованный
 * от Page lineHeight ломает узлы с render — колонтитул с «Seite n von N» пропадал целиком
 * (react-pdf 4.9). Явная высота строки ещё и выравнивает строки с «→» из запасного шрифта.
 */
const LH = { lineHeight: 1.35 };

const s = StyleSheet.create({
  page: { fontFamily: REPORT_FONT_STACK, fontSize: BODY, color: C.ink, paddingTop: 32, paddingBottom: 58, paddingHorizontal: MARGIN_X },
  footer: {
    position: "absolute", left: MARGIN_X, right: MARGIN_X, bottom: 26, borderTopWidth: 0.75, borderTopColor: C.footerRule,
    paddingTop: 5, flexDirection: "row", justifyContent: "space-between", fontSize: 7, color: C.muted,
  },
  headerRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start" },
  meta: { ...LH, fontSize: 7.5, color: C.muted, textAlign: "right" },
  title: { fontSize: BODY * 1.55, fontWeight: 700, letterSpacing: -0.3, lineHeight: 1.2, marginTop: 20 },
  subject: { ...LH, fontSize: 10, color: C.inkSoft, marginTop: 3 },
  period: { ...LH, fontSize: 8, color: C.muted, marginTop: 1 },
  rule: { width: CONTENT_W * 0.22, height: 2, backgroundColor: C.accent, borderRadius: 1, marginTop: 10, marginBottom: 2 },
  label: { ...LH, fontSize: BODY * 0.82, fontWeight: 700, color: C.accent, letterSpacing: 0.55, marginTop: 16, marginBottom: 7 },
  tiles: { flexDirection: "row", flexWrap: "wrap" },
  tile: { width: TILE_W, borderWidth: 0.75, borderColor: C.tileBorder, borderRadius: 5, paddingVertical: 6, paddingHorizontal: 8, marginBottom: TILE_GAP },
  tileValue: { fontSize: BODY * 1.35, fontWeight: 700, lineHeight: 1.2, fontFeatureSettings: TNUM },
  tileLabel: { ...LH, fontSize: 7.5, color: C.muted, marginTop: 1 },
  tileNote: { ...LH, fontSize: 7, color: C.muted, marginTop: 1 },
  factRow: { flexDirection: "row", borderBottomWidth: 0.5, borderBottomColor: C.rowRule, paddingVertical: 3 },
  factLabel: { ...LH, width: "21%", fontSize: 8, color: C.muted, paddingRight: 4 },
  factValue: { ...LH, width: "29%", fontSize: 8.5, paddingRight: 8 },
  factWide: { ...LH, width: "79%", fontSize: 8.5 },
  factWideCols: { width: "79%", flexDirection: "row" },
  factWideCol: { width: "50%", paddingRight: 8 },
  factWideLine: { ...LH, fontSize: 8.5 },
  factsAsOf: { ...LH, fontSize: 7, color: C.muted, marginTop: 4 },
  tocRow: { flexDirection: "row", alignItems: "center", marginBottom: 4 },
  tocTitle: { ...LH, fontSize: 9, color: C.ink, textDecoration: "none" },
  tocLeader: { flexGrow: 1, borderBottomWidth: 1, borderBottomColor: C.leader, borderBottomStyle: "dotted", marginHorizontal: 5, marginTop: 5 },
  tocPage: { ...LH, width: 20, textAlign: "right", fontSize: 9, fontFeatureSettings: TNUM },
  badge: { fontSize: 6.5, fontWeight: 700, color: C.badgeText, backgroundColor: C.badgeBg, borderRadius: 6, paddingHorizontal: 5, paddingVertical: 1, letterSpacing: 0.3 },
  pageHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 12 },
  pageHeaderRight: { alignItems: "flex-end" },
  // Место под пометку INTERN есть всегда: высота шапки одинакова во всех проходах.
  badgeSlot: { height: 12, marginTop: 2, alignItems: "flex-end" },
  // Одна строка всегда: высота шапки не должна зависеть от прохода (см. renderPdf).
  // Узлы с render — без lineHeight: react-pdf 4.9 выбрасывает такой текст при раскладке.
  pageMeta: { width: CONTENT_W * 0.7, fontSize: 7.5, color: C.muted, textAlign: "right", maxLines: 1, textOverflow: "ellipsis" },
  section: { marginBottom: 6 },
  // Заголовок раздела — узел с render (маячок страницы), поэтому интервал отступами, без lineHeight.
  sectionLabel: { fontSize: BODY * 0.82, fontWeight: 700, color: C.accent, letterSpacing: 0.55, paddingTop: 8, paddingBottom: 7 },
  block: { marginBottom: 12 },
  subheading: { ...LH, fontSize: 8.5, fontWeight: 700, marginBottom: 4 },
  muted: { ...LH, fontSize: 8.5, color: C.muted },
  kvRow: { flexDirection: "row", borderBottomWidth: 0.5, borderBottomColor: C.rowRule, paddingVertical: 3 },
  kvLabel: { ...LH, width: "32%", fontSize: 8, color: C.muted, paddingRight: 8 },
  kvValue: { ...LH, width: "68%", fontSize: 8.5 },
  mono: { fontFamily: "Courier", fontSize: 7 },
  // minHeight: шапка — fixed, и когда таблица кончается ровно у края страницы,
  // react-pdf схлопывает её до нуля — заголовки ложатся на первую строку (13.10).
  thead: { flexDirection: "row", minHeight: 19, backgroundColor: C.sketchBg, borderBottomWidth: 0.75, borderBottomColor: C.tileBorder },
  th: { ...LH, fontSize: 7, fontWeight: 700, color: C.muted, paddingVertical: 4, paddingHorizontal: 3 },
  tr: { flexDirection: "row", borderBottomWidth: 0.5, borderBottomColor: C.rowRule },
  td: { ...LH, fontSize: 8, paddingVertical: 3, paddingHorizontal: 3 },
  // Клетка без подписи объясняет себя словами — серым, чтобы её нельзя было
  // принять за подпись: «Отсутствовал» стоит на месте улики, но уликой не является.
  tdStandIn: { ...LH, fontSize: 7.5, color: C.muted, paddingVertical: 3, paddingHorizontal: 3 },
  tdStruck: { ...LH, fontSize: 7.5, color: C.muted, paddingVertical: 3, paddingHorizontal: 3, textDecoration: "line-through" },
  tdImage: { justifyContent: "center", paddingVertical: 2, paddingHorizontal: 3 },
  signLine: { flexDirection: "row", alignItems: "flex-end", marginTop: 6 },
  signLineLabel: { ...LH, fontSize: 8.5 },
  signLineRule: { flexGrow: 1, borderBottomWidth: 0.75, borderBottomColor: C.rail, marginLeft: 6, marginBottom: 1 },
  signLineName: { ...LH, fontSize: 7, color: C.muted, marginTop: 2 },
  tlRow: { flexDirection: "row" },
  tlDate: { ...LH, width: DATE_W, fontSize: 8, color: C.muted, paddingTop: 0.5, fontFeatureSettings: TNUM },
  tlRail: { width: RAIL_W },
  tlLine: { position: "absolute", left: 5.5, top: 0, bottom: 0, width: 1, backgroundColor: C.rail },
  tlDot: { position: "absolute", left: 1.5, top: 2.5, width: 9, height: 9, borderRadius: 4.5, borderWidth: 2 },
  tlBody: { width: TIMELINE_BODY_W, paddingLeft: BODY_PAD, paddingBottom: 10 },
  tlKind: { ...LH, fontSize: 6.8, color: C.muted, letterSpacing: 0.5, fontWeight: 700 },
  tlText: { ...LH, fontSize: 8.5 },
  grid: { flexDirection: "row", flexWrap: "wrap", marginTop: 4 },
  figure: { marginRight: 6, marginBottom: 6 },
  sketchFrame: { borderWidth: 0.75, borderColor: C.tileBorder, backgroundColor: C.sketchBg, borderRadius: 4, padding: 3 },
  caption: { ...LH, fontSize: 6.8, color: C.muted, marginTop: 2 },
  placeholder: { backgroundColor: C.placeholder, borderWidth: 0.75, borderColor: C.tileBorder, borderRadius: 4, justifyContent: "center", alignItems: "center", padding: 4 },
  placeholderText: { ...LH, fontSize: 6.5, color: C.muted, textAlign: "center" },
});

/** Где раздел начался и закончился — по финальной раскладке react-pdf. */
export type PageMap = { start: Map<string, number>; end: Map<string, number> };
const emptyPageMap = (): PageMap => ({ start: new Map(), end: new Map() });

/**
 * Проход рендера. layout — только раскладка: картинки заменены пустыми блоками той же
 * геометрии, в оглавлении пустые номера той же ширины. final — номера и заголовки разделов
 * в шапке по карте прохода layout. plain — запасной: без номеров и без заголовков в шапке.
 */
export type Pass = { kind: "layout" } | { kind: "final"; pages: PageMap } | { kind: "plain" };

type Ctx = { doc: ReportDocument; images: ImageMap; upper: (s: string) => string; pass: Pass; track: PageMap };

/** Стрелки (U+2190–21FF) — знаки, которых нет в Noto Sans; берутся из Noto Sans Symbols. */
const SYMBOL_CHARS = /([\u2190-\u21ff]+)/;

/**
 * Текст со стрелками: стрелка — вложенный Text запасного шрифта размером 0.82 от строки.
 * У Noto Sans Symbols выше асцендер: той же высоты стрелка раздвигала строку («Basis → Fahrer»
 * стояла с лишним отступом сверху), уменьшенная — нет, и читается так же.
 */
function sym(text: string, fontSize: number): React.ReactNode {
  if (!SYMBOL_CHARS.test(text)) return text;
  return text.split(SYMBOL_CHARS).map((part, i) =>
    i % 2 === 1 ? (
      <Text key={i} style={{ fontFamily: REPORT_SYMBOLS, fontSize: fontSize * 0.82 }}>{part}</Text>
    ) : (
      part
    ),
  );
}

function assertNever(x: never): never {
  throw new Error(`pdf: unknown block ${JSON.stringify(x)}`);
}

/**
 * Логотип — только словесный знак «KEPwise» с синей точкой (решение владельца: знак «K» рядом
 * со словом читался как двойной логотип). Рисуется шрифтом отчёта, а не PNG из SVG: в SVG
 * надпись — <text> шрифтом Geist, а в серверной функции системных шрифтов нет.
 */
function Logo({ fontSize }: { fontSize: number }) {
  const text = { fontSize, fontWeight: 700, letterSpacing: -fontSize * 0.04, lineHeight: 1 } as const;
  const dot = fontSize * 0.22;
  return (
    <View style={{ flexDirection: "row", alignItems: "flex-end" }}>
      <Text style={[text, { color: C.ink }]}>KEP</Text>
      <Text style={[text, { color: C.wise }]}>wise</Text>
      <View style={{ width: dot, height: dot, borderRadius: dot / 2, backgroundColor: C.accent, marginLeft: fontSize * 0.06, marginBottom: fontSize * 0.11 }} />
    </View>
  );
}

function Label({ ctx, children }: { ctx: Ctx; children: string }) {
  return <Text style={s.label}>{ctx.upper(children)}</Text>;
}

function Footer({ doc }: { doc: ReportDocument }) {
  return (
    <View style={s.footer} fixed>
      {/* Длинное название (инструктаж на три строки) налезало на «Стр. 2 из 3»
          (29.09): слева — одна строка с многоточием, номер страницы не сжимается. */}
      <Text style={{ flex: 1, marginRight: 12, maxLines: 1, textOverflow: "ellipsis" }}>
        {doc.footerNote ?? `KEPwise · ${doc.title}`}
      </Text>
      <Text
        style={{ flexShrink: 0, fontFeatureSettings: TNUM }}
        render={({ pageNumber, totalPages }) => doc.pageLabel.replace("{n}", String(pageNumber)).replace("{total}", String(totalPages))}
      />
    </View>
  );
}

/**
 * Значение на всю строку. Список от четырёх пунктов (темы инструктажа, по
 * одной на строке) делится на две колонки — читается сверху вниз, слева
 * направо, и занимает половину высоты.
 */
function WideFactValue({ value }: { value: string }) {
  const lines = value.split("\n").map((l) => l.trim()).filter(Boolean);
  if (lines.length < 4) return <Text style={s.factWide}>{sym(lines.join("\n"), 8.5)}</Text>;
  const half = Math.ceil(lines.length / 2);
  return (
    <View style={s.factWideCols}>
      {[lines.slice(0, half), lines.slice(half)].map((col, i) => (
        <View key={i} style={s.factWideCol}>
          {col.map((line, j) => (
            <Text key={j} style={s.factWideLine}>{sym(line, 8.5)}</Text>
          ))}
        </View>
      ))}
    </View>
  );
}

function SummaryPage({ ctx }: { ctx: Ctx }) {
  const { doc, pass } = ctx;
  const rows = factRows(doc.summary.facts);
  return (
    <Page size="A4" style={s.page} wrap>
      <View style={s.headerRow}>
        <Logo fontSize={24} />
        <View>
          <Text style={s.meta}>{doc.company}</Text>
          <Text style={s.meta}>{doc.generatedAt}</Text>
        </View>
      </View>
      <Text style={s.title}>{doc.title}</Text>
      <Text style={s.subject}>{doc.subject}</Text>
      <Text style={s.period}>{doc.period}</Text>
      <View style={s.rule} />

      {doc.summary.tiles.length > 0 && (
        <View>
          <Label ctx={ctx}>{doc.summaryTitle}</Label>
          <View style={s.tiles}>
            {doc.summary.tiles.map((t, i) => (
              <View key={i} style={[s.tile, { marginRight: i % 3 === 2 ? 0 : TILE_GAP }]} wrap={false}>
                <Text style={s.tileValue}>{sym(t.value, BODY * 1.35)}</Text>
                <Text style={s.tileLabel}>{t.label}</Text>
                {t.note ? <Text style={[s.tileNote, t.tone === "alert" ? { color: C.alert } : {}]}>{t.note}</Text> : null}
              </View>
            ))}
          </View>
        </View>
      )}

      {doc.summary.facts.length > 0 && (
        <View>
          <Label ctx={ctx}>{doc.factsTitle}</Label>
          {rows.map((row, i) => (
            <View key={i} style={s.factRow} wrap={false}>
              {row.map((f, j) =>
                f.wide ? (
                  <React.Fragment key={j}>
                    <Text style={s.factLabel}>{f.label}</Text>
                    <WideFactValue value={f.value} />
                  </React.Fragment>
                ) : (
                  <React.Fragment key={j}>
                    <Text style={s.factLabel}>{f.label}</Text>
                    <Text style={s.factValue}>{sym(f.value, 8.5)}</Text>
                  </React.Fragment>
                ),
              )}
            </View>
          ))}
          <Text style={s.factsAsOf}>{doc.summary.factsAsOf}</Text>
        </View>
      )}

      {doc.sections.length > 0 && doc.contentsTitle !== "" && (
        <View>
          <Label ctx={ctx}>{doc.contentsTitle}</Label>
          {doc.sections.map((sec) => (
            <View key={sec.id} style={s.tocRow} wrap={false}>
              <Link href={`#sec-${sec.id}`} style={s.tocTitle}>
                <Text>{sec.title}</Text>
              </Link>
              {sec.internal ? <Text style={[s.badge, { marginLeft: 5 }]}>{ctx.upper(doc.internalShort)}</Text> : null}
              {pass.kind === "plain" ? null : (
                <>
                  <View style={s.tocLeader} />
                  <Text style={s.tocPage}>{pass.kind === "final" ? String(pass.pages.start.get(sec.id) ?? "") : ""}</Text>
                </>
              )}
            </View>
          ))}
        </View>
      )}
      <Footer doc={doc} />
    </Page>
  );
}

/** Разделы, которые есть на странице (по карте прохода layout). */
function sectionsOnPage(doc: ReportDocument, pages: PageMap, page: number): ReportSection[] {
  return doc.sections.filter((sec) => (pages.start.get(sec.id) ?? Infinity) <= page && page <= (pages.end.get(sec.id) ?? -Infinity));
}

/**
 * Пометка «внутреннее» в шапке страницы (спек § 5.3). final — только на страницах, где есть
 * внутренний раздел; plain (карта не сошлась) — на всех страницах разделов, если внутренний
 * раздел в документе есть: лишняя пометка безопаснее пропущенной. layout — место без текста.
 */
function internalOnPage(doc: ReportDocument, pass: Pass, page: number): boolean {
  if (pass.kind === "final") return sectionsOnPage(doc, pass.pages, page).some((sec) => sec.internal);
  if (pass.kind === "plain") return doc.sections.some((sec) => sec.internal);
  return false;
}

/**
 * Разделы идут потоком на одной странице с переносом: пустая машина — не 12 страниц по
 * строке. Сводка остаётся отдельной первой страницей.
 */
function SectionsPage({ ctx }: { ctx: Ctx }) {
  const { doc, pass } = ctx;
  return (
    <Page size="A4" style={s.page} wrap>
      <View style={s.pageHeader} fixed>
        <Logo fontSize={15} />
        <View style={s.pageHeaderRight}>
          <Text
            style={s.pageMeta}
            render={({ pageNumber }) => {
              // Только первый раздел страницы: список через «·» не помещался и читался как оглавление.
              const first = pass.kind === "final" ? sectionsOnPage(doc, pass.pages, pageNumber)[0] : undefined;
              return first ? `${doc.subjectShort} · ${first.title}` : doc.subjectShort;
            }}
          />
          <View
            style={s.badgeSlot}
            render={({ pageNumber }) => (internalOnPage(doc, pass, pageNumber) ? <Text style={s.badge}>{doc.internalMark}</Text> : null)}
          />
        </View>
      </View>
      {doc.sections.map((sec) => (
        <SectionView key={sec.id} ctx={ctx} sec={sec} />
      ))}
      <Footer doc={doc} />
    </Page>
  );
}

function SectionView({ ctx, sec }: { ctx: Ctx; sec: ReportSection }) {
  const { track } = ctx;
  return (
    <View id={`sec-${sec.id}`} style={s.section}>
      {/* Пустой элемент до заголовка: react-pdf переносит элемент по minPresenceAhead, только
          если перед ним в том же контейнере что-то есть («перенос улучшит присутствие»). */}
      <View />
      {/* Заголовок раздела — он же маячок страницы для оглавления; не остаётся один внизу страницы. */}
      <Text
        style={s.sectionLabel}
        minPresenceAhead={70}
        render={({ pageNumber }) => {
          track.start.set(sec.id, pageNumber);
          return ctx.upper(sec.title);
        }}
      />
      {sec.blocks.map((b, i) => (
        <Block key={i} ctx={ctx} block={b} />
      ))}
      {/* Маячок конца раздела: для шапки страницы (какие разделы на ней). */}
      <Text
        style={{ fontSize: 1 }}
        render={({ pageNumber }) => {
          track.end.set(sec.id, pageNumber);
          return null;
        }}
      />
    </View>
  );
}

function Block({ ctx, block }: { ctx: Ctx; block: ReportBlock }) {
  switch (block.kind) {
    case "kv":
      return <KvBlock block={block} />;
    case "table":
      return <Table ctx={ctx} block={block} />;
    case "timeline":
      return <Timeline ctx={ctx} block={block} />;
    case "images":
      return <Images ctx={ctx} block={block} />;
    case "empty":
      return <Text style={[s.block, s.muted]}>{block.text}</Text>;
    case "note":
      return <Text style={[s.block, s.muted, { fontSize: 7.5 }]}>{block.text}</Text>;
    case "signline":
      return <SignLine block={block} />;
    default:
      return assertNever(block);
  }
}

const HASH = /^[0-9a-f]{40,}$/i;

function KvBlock({ block }: { block: KeyValueBlock }) {
  return (
    <View style={s.block}>
      {block.rows.map((r, i) => (
        <View key={i} style={s.kvRow} wrap={false}>
          <Text style={s.kvLabel}>{r.label}</Text>
          <Text style={[s.kvValue, HASH.test(r.value) ? s.mono : {}]}>{sym(r.value, 8.5)}</Text>
        </View>
      ))}
    </View>
  );
}

/** Доли колонок по длине содержимого: «Nr.» узкая, комментарий широкий. */
function columnWidths(block: TableBlock): string[] {
  // Построитель задал ширины сам — у клетки с картинкой длины текста нет, и
  // считать её по содержимому значит отдать подписи самую узкую колонку.
  if (block.colWidths?.length === block.columns.length) return block.colWidths;
  const weights = block.columns.map((c, i) => {
    const headerWord = Math.max(...c.split(/\s+/).map((w) => w.length));
    let cell = 0;
    for (const r of block.rows.slice(0, 200)) {
      const v = r[i] === undefined ? null : cellText(r[i]);
      cell = Math.max(cell, v === null ? 1 : String(v).length);
    }
    // Длинный текст не забирает всю ширину: «80 %» в узкой колонке не должно переноситься.
    return Math.min(32, Math.max(3, headerWord, cell)) + 3;
  });
  const sum = weights.reduce((a, b) => a + b, 0);
  return weights.map((w) => `${((w / sum) * 100).toFixed(3)}%`);
}

function Table({ ctx, block }: { ctx: Ctx; block: TableBlock }) {
  const widths = columnWidths(block);
  /** Ширина колонки в пунктах — картинке в клетке нужен предел в числах, не в процентах. */
  const points = (w: string) => (parseFloat(w) / 100) * CONTENT_W;
  const align = (i: number) => (block.numeric?.[i] ? { textAlign: "right" as const, fontFeatureSettings: TNUM } : {});
  return (
    <View style={s.block}>
      {/* Пустой элемент первым: без него minPresenceAhead у подписи не срабатывает (см. SectionView).
          Без подписи — невидимый держатель: шапка таблицы не остаётся одна внизу страницы. */}
      <View />
      {block.title ? <Text style={s.subheading} minPresenceAhead={48}>{block.title}</Text> : <View minPresenceAhead={40} />}
      <View>
        {/* Шапка fixed внутри таблицы — повторяется на каждой странице, куда переехала таблица. */}
        <View style={s.thead} fixed>
          {block.columns.map((c, i) => (
            <Text key={i} style={[s.th, { width: widths[i] }, align(i)]}>{c}</Text>
          ))}
        </View>
        {block.rows.map((r, ri) => (
          // Строка с подписью не рвётся между страницами (wrap={false}), а шапка
          // выше — fixed: таблица переезжает на второй лист со своей шапкой.
          <View
            key={ri}
            style={[s.tr, block.rowHeight ? { minHeight: block.rowHeight, alignItems: "center" } : {}]}
            wrap={false}
          >
            {r.map((cell, i) => {
              if (isImageCell(cell)) {
                return (
                  <SignatureTd
                    key={i}
                    ctx={ctx}
                    cell={cell}
                    width={widths[i]}
                    maxWidth={points(widths[i]) - 6}
                    height={(block.rowHeight ?? 26) - 6}
                  />
                );
              }
              const v = cellText(cell);
              // `undefined` — тоже пусто, а не слово «undefined» в документе: построитель,
              // достающий подпись из карты по ключу, при незнакомом ключе даёт именно его
              // (так `monthly_round` печатался словом в досье, которое хранят 10 лет).
              return <Text key={i} style={[s.td, { width: widths[i] }, align(i)]}>{v == null || v === "" ? "—" : sym(String(v), 8)}</Text>;
            })}
          </View>
        ))}
      </View>
    </View>
  );
}

const DOT: Record<TimelineTone, { borderColor: string; backgroundColor: string }> = {
  default: { borderColor: C.accent, backgroundColor: C.white },
  alert: { borderColor: C.alert, backgroundColor: C.alert },
  repair: { borderColor: C.ink, backgroundColor: C.white },
};

function Timeline({ ctx, block }: { ctx: Ctx; block: TimelineBlock }) {
  return (
    <View style={s.block}>
      {block.items.map((it, i) => (
        <TimelineRow key={i} ctx={ctx} item={it} />
      ))}
    </View>
  );
}

function TimelineRow({ ctx, item }: { ctx: Ctx; item: TimelineItem }) {
  const hasImages = Boolean(item.images?.length);
  return (
    // Пункт без картинок не рвётся между страницами; с картинками — рвётся между ними.
    <View style={s.tlRow} wrap={hasImages}>
      <Text style={s.tlDate}>{item.date}</Text>
      <View style={s.tlRail}>
        <View style={s.tlLine} />
        <View style={[s.tlDot, DOT[item.tone]]} />
      </View>
      <View style={s.tlBody}>
        <Text style={[s.tlKind, item.tone === "alert" ? { color: C.alert } : {}]} minPresenceAhead={30}>{ctx.upper(item.kindLabel)}</Text>
        {item.text ? <Text style={s.tlText}>{sym(item.text, 8.5)}</Text> : null}
        {hasImages ? (
          <View style={s.grid}>
            {item.images!.map((ref, i) => (
              <Figure key={`${i}-${ref.key}`} ctx={ctx} image={ref} width={TIMELINE_BODY_W * (kindOf(ref.key) === "sketch" ? 0.34 : 0.22)} />
            ))}
          </View>
        ) : null}
        {item.signature ? (
          <View style={{ marginTop: 4 }}>
            <Figure ctx={ctx} image={item.signature} width={90} />
          </View>
        ) : null}
        {item.hash ? <Text style={[s.mono, { color: C.muted, marginTop: 2 }]}>SHA-256 {item.hash}</Text> : null}
      </View>
    </View>
  );
}

function Images({ ctx, block }: { ctx: Ctx; block: ImageBlock }) {
  return (
    <View style={s.block}>
      <View />
      {block.title ? <Text style={s.subheading} minPresenceAhead={80}>{block.title}</Text> : null}
      <View style={s.grid}>
        {block.images.map((ref, i) => {
          const kind = kindOf(ref.key);
          const width = CONTENT_W * (kind === "sketch" ? 0.48 : kind === "signature" ? 0.3 : 0.235) - 6;
          return <Figure key={`${i}-${ref.key}`} ctx={ctx} image={ref} width={width} />;
        })}
      </View>
    </View>
  );
}

type ImageKind = "sketch" | "photo" | "signature";

/** Вид картинки — по префиксу ключа, который ставят построители разделов. */
function kindOf(key: string): ImageKind {
  const prefix = key.split(":")[0];
  if (prefix === "sketch") return "sketch";
  if (prefix === "sig" || prefix === "hsig") return "signature";
  return "photo";
}

/** Размер PNG из заголовка IHDR; не PNG — null. */
function pngSize(buf: Buffer): { w: number; h: number } | null {
  if (buf.length < 24 || buf.readUInt32BE(0) !== 0x89504e47) return null;
  const w = buf.readUInt32BE(16);
  const h = buf.readUInt32BE(20);
  return w > 0 && h > 0 ? { w, h } : null;
}

/**
 * Подпись внутри клетки таблицы — так устроен бумажный бланк фирмы: номер, имя,
 * дата и сама подпись в одной строке.
 *
 * Высоту клетки задаёт таблица, а не картинка: одинаковая высота строк делает
 * список читаемым и, главное, одинаковой раскладку в оба прохода рендера
 * (см. renderPdf) — иначе номера страниц в оглавлении не сошлись бы.
 */
function SignatureTd({
  ctx, cell, width, maxWidth, height,
}: { ctx: Ctx; cell: ImageCell; width: string; maxWidth: number; height: number }) {
  // Подписи нет — слова серым. Пустая клетка читалась бы как «забыли приложить».
  if (!cell.image) {
    // Зачёркнутая клетка (заменённая отметка пересчёта): пустая остаётся пустой, а не «—».
    if (cell.struck) return <Text style={[s.tdStruck, { width }]}>{cell.text}</Text>;
    return <Text style={[s.tdStandIn, { width }]}>{cell.text || "—"}</Text>;
  }
  const img = ctx.images[cell.image.key];
  if (!img) {
    // Файл не скачался — серая плашка на месте подписи; число таких документ
    // объявляет отдельной пометкой. Пустая клетка выглядела бы как «не подписал».
    return (
      <View style={[s.tdImage, { width }]}>
        <View style={[s.placeholder, { width: Math.min(maxWidth, 90), height }]}>
          <Text style={s.placeholderText}>{ctx.doc.photoUnavailable}</Text>
        </View>
      </View>
    );
  }
  const size = pngSize(img.data);
  const ratio = size ? size.h / size.w : 0.4;
  // Высокая узкая подпись (фото росчерка с бумаги, 13.10) в клетке обычной
  // высоты — полсантиметра шириной и не читается. Ей даём вдвое больше высоты:
  // строка этого человека подрастает. Только по признаку клетки (`tall`):
  // подпись пальцем остаётся в общей высоте строк, какой бы ни был её холст.
  let h = cell.tall && ratio > TALL_SIGNATURE_RATIO ? height * 2.1 : height;
  let w = h / ratio;
  if (w > maxWidth) {
    w = maxWidth;
    h = maxWidth * ratio;
  }
  const src = { data: img.data, format: img.mime === "image/png" ? ("png" as const) : ("jpg" as const) };
  return (
    <View style={[s.tdImage, { width }]}>
      {/* Проход layout: блок той же геометрии вместо картинки — pdfkit не встраивает
          шестьдесят подписей ради раскладки, которая идёт в мусор. */}
      {ctx.pass.kind === "layout" ? (
        <View style={{ width: w, height: h }} />
      ) : (
        /* eslint-disable-next-line jsx-a11y/alt-text -- Image из @react-pdf: у PDF-картинки нет alt. */
        <Image src={src} style={{ width: w, height: h, objectFit: "contain", objectPosition: "left" }} />
      )}
    </View>
  );
}

/** Линия под подпись от руки на распечатке (образец фирмы: подпись инструктирующего). */
function SignLine({ block }: { block: SignLineBlock }) {
  return (
    <View style={s.block} wrap={false}>
      <View style={s.signLine}>
        <Text style={s.signLineLabel}>{block.label}:</Text>
        <View style={s.signLineRule} />
      </View>
      {block.name ? <Text style={s.signLineName}>{block.name}</Text> : null}
    </View>
  );
}

/* eslint-disable jsx-a11y/alt-text -- Image здесь из @react-pdf: у PDF-картинки нет alt, правило для HTML <img>. */
function Figure({ ctx, image, width }: { ctx: Ctx; image: ImageRef; width: number }) {
  const kind = kindOf(image.key);
  const img = ctx.images[image.key];
  const inner = kind === "sketch" ? width - 6.5 : width;
  // Размер считается одинаково во всех проходах: фото 4:3, эскиз и подпись — по заголовку PNG.
  let height: number;
  if (kind === "photo") height = width * 0.75;
  else {
    const size = img ? pngSize(img.data) : null;
    const ratio = size ? size.h / size.w : kind === "sketch" ? 0.5 : 0.4;
    height = kind === "signature" ? Math.min(inner * ratio, 48) : inner * ratio;
  }
  // Проход layout: пустой блок той же геометрии вместо картинки — pdfkit не встраивает
  // 200 JPEG ради раскладки, которая идёт в мусор.
  const layoutOnly = ctx.pass.kind === "layout";
  let body: React.ReactNode;
  if (!img) {
    // Не скачалось — серая плашка, документ собирается дальше (спек § 7).
    body = (
      <View style={[s.placeholder, { width, height: Math.max(height, 30) }]}>
        <Text style={s.placeholderText}>{ctx.doc.photoUnavailable}</Text>
      </View>
    );
  } else {
    const src = { data: img.data, format: img.mime === "image/png" ? ("png" as const) : ("jpg" as const) };
    body =
      kind === "sketch" ? (
        <View style={[s.sketchFrame, { width }]}>
          {layoutOnly ? <View style={{ width: inner, height }} /> : <Image src={src} style={{ width: inner, height, objectFit: "contain" }} />}
        </View>
      ) : layoutOnly ? (
        <View style={{ width, height }} />
      ) : kind === "photo" ? (
        <Image src={src} style={{ width, height, objectFit: "cover", borderRadius: 4 }} />
      ) : (
        <Image src={src} style={{ width, height, objectFit: "contain", objectPosition: "left" }} />
      );
  }
  return (
    <View style={[s.figure, { width }]} wrap={false}>
      {body}
      {image.caption ? <Text style={s.caption}>{sym(image.caption, 6.8)}</Text> : null}
    </View>
  );
}
/* eslint-enable jsx-a11y/alt-text */

function ReportPdf({ doc, images, pass, track }: { doc: ReportDocument; images: ImageMap; pass: Pass; track: PageMap }) {
  const lang = doc.locale === "en" ? "en-GB" : doc.locale;
  const ctx: Ctx = { doc, images, upper: (x) => x.toLocaleUpperCase(lang), pass, track };
  return (
    <Document title={`${doc.title} · ${doc.subject}`} author={doc.company} creator="KEPwise" producer="KEPwise" language={lang}>
      <SummaryPage ctx={ctx} />
      {doc.sections.length > 0 ? <SectionsPage ctx={ctx} /> : null}
    </Document>
  );
}

function samePages(a: PageMap, b: PageMap): boolean {
  const same = (x: Map<string, number>, y: Map<string, number>) => x.size === y.size && [...x].every(([k, v]) => y.get(k) === v);
  return same(a.start, b.start) && same(a.end, b.end);
}

/**
 * Номера страниц в оглавлении и заголовки разделов в шапке — два прохода. Первый (layout)
 * только раскладывает: картинки — пустые блоки той же геометрии, номера — пустые той же
 * ширины; записывает, на каких страницах начался и закончился каждый раздел. Второй печатает
 * по этой карте и записывает её снова. Совпало — номера верные. Не совпало — третий проход
 * без номеров и заголовков в шапке: неверный номер хуже отсутствующего.
 * `onPass` — для тестов и замеров: вид прохода, время и записанная в нём карта страниц.
 * На результат не влияет.
 */
export async function renderPdf(
  doc: ReportDocument,
  images: ImageMap,
  onPass?: (pass: Pass["kind"], ms: number, map: PageMap) => void,
): Promise<Buffer> {
  await prepareReportFonts();
  const render = async (pass: Pass, track: PageMap) => {
    const t0 = performance.now();
    const buf = await renderToBuffer(<ReportPdf doc={doc} images={images} pass={pass} track={track} />);
    onPass?.(pass.kind, performance.now() - t0, track);
    return buf;
  };
  if (doc.sections.length === 0) return render({ kind: "plain" }, emptyPageMap());

  const layout = emptyPageMap();
  await render({ kind: "layout" }, layout);
  const complete = (m: PageMap) => m.start.size === doc.sections.length && m.end.size === doc.sections.length;
  if (complete(layout)) {
    const check = emptyPageMap();
    const buf = await render({ kind: "final", pages: layout }, check);
    if (samePages(layout, check)) return buf;
  }
  return render({ kind: "plain" }, emptyPageMap());
}
