// PDF из нейтрального документа отчёта (спек § 5.3). Документ отдают страховой или
// покупателю, поэтому вид — по макету, согласованному владельцем
// (.superpowers/sdd/2026-09-15-reports-hub-vehicle-dossier/pdf-design-notes.md).
// Рендерер про машину ничего не знает: только блоки документа и картинки по ключам.
import React from "react";
import { Circle, Document, G, Image, Link, Page, Polygon, Rect, StyleSheet, Svg, Text, View, renderToBuffer } from "@react-pdf/renderer";
import type {
  ImageBlock, ImageMap, ImageRef, KeyValueBlock, ReportBlock, ReportDocument, ReportSection, TableBlock, TimelineBlock, TimelineItem, TimelineTone,
} from "@/lib/reports/document";
import { REPORT_FONT_STACK, REPORT_SYMBOLS, registerReportFonts } from "./fonts";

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
  factsAsOf: { ...LH, fontSize: 7, color: C.muted, marginTop: 4 },
  tocRow: { flexDirection: "row", alignItems: "center", marginBottom: 4 },
  tocTitle: { ...LH, fontSize: 9, color: C.ink, textDecoration: "none" },
  tocLeader: { flexGrow: 1, borderBottomWidth: 1, borderBottomColor: C.leader, borderBottomStyle: "dotted", marginHorizontal: 5, marginTop: 5 },
  tocPage: { ...LH, width: 20, textAlign: "right", fontSize: 9, fontFeatureSettings: TNUM },
  badge: { fontSize: 6.5, fontWeight: 700, color: C.badgeText, backgroundColor: C.badgeBg, borderRadius: 6, paddingHorizontal: 5, paddingVertical: 1, letterSpacing: 0.3 },
  pageHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 8 },
  pageHeaderRight: { maxWidth: "70%", alignItems: "flex-end" },
  block: { marginBottom: 12 },
  subheading: { ...LH, fontSize: 8.5, fontWeight: 700, marginBottom: 4 },
  muted: { ...LH, fontSize: 8.5, color: C.muted },
  kvRow: { flexDirection: "row", borderBottomWidth: 0.5, borderBottomColor: C.rowRule, paddingVertical: 3 },
  kvLabel: { ...LH, width: "32%", fontSize: 8, color: C.muted, paddingRight: 8 },
  kvValue: { ...LH, width: "68%", fontSize: 8.5 },
  mono: { fontFamily: "Courier", fontSize: 7 },
  thead: { flexDirection: "row", backgroundColor: C.sketchBg, borderBottomWidth: 0.75, borderBottomColor: C.tileBorder },
  th: { ...LH, fontSize: 7, fontWeight: 700, color: C.muted, paddingVertical: 4, paddingHorizontal: 3 },
  tr: { flexDirection: "row", borderBottomWidth: 0.5, borderBottomColor: C.rowRule },
  td: { ...LH, fontSize: 8, paddingVertical: 3, paddingHorizontal: 3 },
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

/** Номера первых страниц разделов: null — оглавление без номеров. */
type ContentsMode = { kind: "numbers"; pages: Map<string, number> } | { kind: "blank" } | { kind: "plain" };

type Ctx = { doc: ReportDocument; images: ImageMap; upper: (s: string) => string };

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

/** Логотип KEPwise. Рисуется примитивами PDF, а не PNG из SVG: у SVG надпись — <text>
 *  шрифтом Geist, а в серверной функции системных шрифтов нет, надпись пропала бы. */
function Logo({ width }: { width: number }) {
  const k = width / 300;
  return (
    <View style={{ width, height: 64 * k }}>
      <Svg viewBox="0 0 300 64" width={width} height={64 * k} style={{ position: "absolute", left: 0, top: 0 }}>
        <G transform="translate(0 4) scale(.11)">
          <Rect x={126} y={140} width={44} height={236} fill={C.ink} />
          <Polygon points="170,235 256,140 310,140 212,256 314,376 256,376 170,278" fill={C.ink} />
          <Circle cx={392} cy={144} r={48} fill={C.accent} />
        </G>
      </Svg>
      <View style={{ position: "absolute", left: 66 * k, top: 10 * k, flexDirection: "row", alignItems: "flex-end" }}>
        <Text style={{ fontSize: 40 * k, fontWeight: 700, letterSpacing: -1.6 * k, lineHeight: 1, color: C.ink }}>KEP</Text>
        <Text style={{ fontSize: 40 * k, fontWeight: 700, letterSpacing: -1.6 * k, lineHeight: 1, color: C.wise }}>wise</Text>
        <View style={{ width: 9 * k, height: 9 * k, borderRadius: 4.5 * k, backgroundColor: C.accent, marginLeft: 2.5 * k, marginBottom: 4.5 * k }} />
      </View>
    </View>
  );
}

function Label({ ctx, children }: { ctx: Ctx; children: string }) {
  return <Text style={s.label}>{ctx.upper(children)}</Text>;
}

function Footer({ doc }: { doc: ReportDocument }) {
  return (
    <View style={s.footer} fixed>
      <Text>KEPwise · {doc.title}</Text>
      <Text
        style={{ fontFeatureSettings: TNUM }}
        render={({ pageNumber, totalPages }) => doc.pageLabel.replace("{n}", String(pageNumber)).replace("{total}", String(totalPages))}
      />
    </View>
  );
}

function SummaryPage({ ctx, contents }: { ctx: Ctx; contents: ContentsMode }) {
  const { doc } = ctx;
  const factRows: ReportDocument["summary"]["facts"][] = [];
  for (let i = 0; i < doc.summary.facts.length; i += 2) factRows.push(doc.summary.facts.slice(i, i + 2));
  return (
    <Page size="A4" style={s.page} wrap>
      <View style={s.headerRow}>
        <Logo width={CONTENT_W * 0.3} />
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
          {factRows.map((row, i) => (
            <View key={i} style={s.factRow} wrap={false}>
              {row.map((f, j) => (
                <React.Fragment key={j}>
                  <Text style={s.factLabel}>{f.label}</Text>
                  <Text style={s.factValue}>{sym(f.value, 8.5)}</Text>
                </React.Fragment>
              ))}
            </View>
          ))}
          <Text style={s.factsAsOf}>{doc.summary.factsAsOf}</Text>
        </View>
      )}

      {doc.sections.length > 0 && (
        <View>
          <Label ctx={ctx}>{doc.contentsTitle}</Label>
          {doc.sections.map((sec) => (
            <View key={sec.id} style={s.tocRow} wrap={false}>
              <Link href={`#sec-${sec.id}`} style={s.tocTitle}>
                <Text>{sec.title}</Text>
              </Link>
              {sec.internal ? <Text style={[s.badge, { marginLeft: 5 }]}>{ctx.upper(doc.internalShort)}</Text> : null}
              {contents.kind === "plain" ? null : (
                <>
                  <View style={s.tocLeader} />
                  <Text style={s.tocPage}>{contents.kind === "numbers" ? String(contents.pages.get(sec.id) ?? "") : ""}</Text>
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

function SectionPage({ ctx, sec, track }: { ctx: Ctx; sec: ReportSection; track: Map<string, number> }) {
  const { doc } = ctx;
  return (
    <Page size="A4" style={s.page} wrap>
      <View style={s.pageHeader} fixed>
        <Logo width={CONTENT_W * 0.22} />
        <View style={s.pageHeaderRight}>
          <Text style={s.meta}>{doc.subject} · {sec.title}</Text>
          {/* Пометка «внутреннее» — на каждой странице раздела (спек § 5.3), не только в конструкторе. */}
          {sec.internal ? <Text style={[s.badge, { marginTop: 3 }]}>{doc.internalMark}</Text> : null}
        </View>
      </View>
      <View id={`sec-${sec.id}`}>
        {/* Невидимый маячок: на финальной раскладке react-pdf сообщает, на какой странице начался раздел. */}
        <Text
          style={{ fontSize: 1 }}
          render={({ pageNumber }) => {
            track.set(sec.id, pageNumber);
            return null;
          }}
        />
        <Label ctx={ctx}>{sec.title}</Label>
      </View>
      {sec.blocks.map((b, i) => (
        <Block key={i} ctx={ctx} block={b} />
      ))}
      <Footer doc={doc} />
    </Page>
  );
}

function Block({ ctx, block }: { ctx: Ctx; block: ReportBlock }) {
  switch (block.kind) {
    case "kv":
      return <KvBlock block={block} />;
    case "table":
      return <Table block={block} />;
    case "timeline":
      return <Timeline ctx={ctx} block={block} />;
    case "images":
      return <Images ctx={ctx} block={block} />;
    case "empty":
      return <Text style={[s.block, s.muted]}>{block.text}</Text>;
    case "note":
      return <Text style={[s.block, s.muted, { fontSize: 7.5 }]}>{block.text}</Text>;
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
  const weights = block.columns.map((c, i) => {
    const headerWord = Math.max(...c.split(/\s+/).map((w) => w.length));
    let cell = 0;
    for (const r of block.rows.slice(0, 200)) cell = Math.max(cell, r[i] === null || r[i] === undefined ? 1 : String(r[i]).length);
    // Длинный текст не забирает всю ширину: «80 %» в узкой колонке не должно переноситься.
    return Math.min(32, Math.max(3, headerWord, cell)) + 3;
  });
  const sum = weights.reduce((a, b) => a + b, 0);
  return weights.map((w) => `${((w / sum) * 100).toFixed(3)}%`);
}

function Table({ block }: { block: TableBlock }) {
  const widths = columnWidths(block);
  const align = (i: number) => (block.numeric?.[i] ? { textAlign: "right" as const, fontFeatureSettings: TNUM } : {});
  return (
    <View style={s.block}>
      {block.title ? <Text style={s.subheading} minPresenceAhead={48}>{block.title}</Text> : null}
      <View>
        {/* Шапка fixed внутри таблицы — повторяется на каждой странице, куда переехала таблица. */}
        <View style={s.thead} fixed>
          {block.columns.map((c, i) => (
            <Text key={i} style={[s.th, { width: widths[i] }, align(i)]}>{c}</Text>
          ))}
        </View>
        {block.rows.map((r, ri) => (
          <View key={ri} style={s.tr} wrap={false}>
            {r.map((v, i) => (
              <Text key={i} style={[s.td, { width: widths[i] }, align(i)]}>{v === null || v === "" ? "—" : sym(String(v), 8)}</Text>
            ))}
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
            {item.images!.map((ref) => (
              <Figure key={ref.key} ctx={ctx} image={ref} width={TIMELINE_BODY_W * (kindOf(ref.key) === "sketch" ? 0.34 : 0.22)} />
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
      {block.title ? <Text style={s.subheading} minPresenceAhead={80}>{block.title}</Text> : null}
      <View style={s.grid}>
        {block.images.map((ref) => {
          const kind = kindOf(ref.key);
          const width = CONTENT_W * (kind === "sketch" ? 0.48 : kind === "signature" ? 0.3 : 0.235) - 6;
          return <Figure key={ref.key} ctx={ctx} image={ref} width={width} />;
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

/* eslint-disable jsx-a11y/alt-text -- Image здесь из @react-pdf: у PDF-картинки нет alt, правило для HTML <img>. */
function Figure({ ctx, image, width }: { ctx: Ctx; image: ImageRef; width: number }) {
  const kind = kindOf(image.key);
  const img = ctx.images[image.key];
  const inner = kind === "sketch" ? width - 6.5 : width;
  let height: number;
  if (kind === "photo") height = width * 0.75;
  else {
    const size = img ? pngSize(img.data) : null;
    const ratio = size ? size.h / size.w : kind === "sketch" ? 0.5 : 0.4;
    height = kind === "signature" ? Math.min(inner * ratio, 48) : inner * ratio;
  }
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
          <Image src={src} style={{ width: inner, height, objectFit: "contain" }} />
        </View>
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

function ReportPdf({ doc, images, contents, track }: { doc: ReportDocument; images: ImageMap; contents: ContentsMode; track: Map<string, number> }) {
  const lang = doc.locale === "en" ? "en-GB" : doc.locale;
  const ctx: Ctx = { doc, images, upper: (x) => x.toLocaleUpperCase(lang) };
  return (
    <Document title={`${doc.title} · ${doc.subject}`} author={doc.company} creator="KEPwise" producer="KEPwise" language={lang}>
      <SummaryPage ctx={ctx} contents={contents} />
      {doc.sections.map((sec) => (
        <SectionPage key={sec.id} ctx={ctx} sec={sec} track={track} />
      ))}
    </Document>
  );
}

function samePages(a: Map<string, number>, b: Map<string, number>): boolean {
  return a.size === b.size && [...a].every(([k, v]) => b.get(k) === v);
}

/**
 * Номера страниц в оглавлении — два прохода. Первый раскладывает документ с пустыми
 * номерами той же ширины и записывает, где начался каждый раздел; второй печатает эти
 * номера и записывает снова. Совпало — номера верные. Не совпало (оглавление сдвинуло
 * раскладку) — третий проход без номеров: неверный номер хуже отсутствующего.
 */
export async function renderPdf(doc: ReportDocument, images: ImageMap): Promise<Buffer> {
  registerReportFonts();
  const render = (contents: ContentsMode, track: Map<string, number>) =>
    renderToBuffer(<ReportPdf doc={doc} images={images} contents={contents} track={track} />);
  if (doc.sections.length === 0) return render({ kind: "plain" }, new Map());

  const first = new Map<string, number>();
  await render({ kind: "blank" }, first);
  if (first.size === doc.sections.length) {
    const second = new Map<string, number>();
    const buf = await render({ kind: "numbers", pages: first }, second);
    if (samePages(first, second)) return buf;
  }
  return render({ kind: "plain" }, new Map());
}
