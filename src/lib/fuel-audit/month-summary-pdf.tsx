// src/lib/fuel-audit/month-summary-pdf.tsx — PDF итога месяца аудита топлива: вложение письма
// владельцам. A4 портрет, те же шесть блоков в том же порядке и с теми же ключами словаря
// (`fuelSum*`), что и экран `month-summary.tsx`; примечание сверху, подвал «действителен на момент
// закрытия». Людей печатаем всех (`shown` + `hidden`), в письме их пять.
// Полный отчёт (спек 2026-11-12): под итогом — блок 8 «Замечания и решения» (сразу за итогом через черту,
// все замечания месяца по людям, с решением, подписью и комментарием аудитора) и блок 9 «Журнал
// месяца». Комментарии печатаются только в блоке 8: в «С кем говорить» их больше нет. Данных для
// блоков нет (`report: null` — чтение не удалось) — вместо них одна строка, а не неполный список.
//
// Правила точности те же, что на экране: оценка перерасхода всегда с «≈» и не складывается с точной
// суммой нарушений; нет оценки — прочерк; разница с прошлым месяцем — только когда снимок есть у
// обоих; нарушений нет — словами, не нулями.
// Имена, номера и комментарии — текст пользователя: длинное слово без пробелов рвём посимвольно
// (шрифт отчётов переносы выключает), иначе оно уехало бы за поле страницы.
// Шрифты — Noto из отчётов (кириллица и буквы ro/tr/pl): эмодзи в них нет, значок колонки рисуется
// контуром (`Svg`), не печатается. Вид — как у письма итога (вариант А): шапка «KEPwise», плитки,
// строки людей с плашкой повтора; содержание и правила точности от оформления не зависят.
import React from "react";
import { Document, Page, Path, StyleSheet, Svg, Text, View, renderToBuffer, type TextProps } from "@react-pdf/renderer";
import { dateIn, formatDate, formatDateTime, formatNumber } from "@/lib/i18n/datetime";
import { t as tRaw, tFormat as tFormatRaw, type Locale } from "@/lib/i18n/messages";
import { REPORT_FONT_STACK, prepareReportFonts } from "@/lib/reports/render/fonts";
import { deltaOf, type ColumnWord, type MonthSummarySnapshot } from "./month-summary";
import {
  byRuleLabel, fleetNoDataText, hasNoFills, objectionText, personTitle, tileTones, type PersonLine, type SummaryScreenModel,
} from "./month-summary-screen";
import { monthShortLabel } from "./month-label";
import type { FindingVerdict, MonthKey } from "./month";
import { findingText, ruleNameKey, secondLine, type FindingFormat } from "./findings-query";
import { journalEventText } from "./month-text";
import type { ReportBlock, ReportJournalRow, ReportRow, SummaryReport } from "./month-summary-report";

export type SummaryPdfInput = {
  locale: Locale;
  timezone: string;
  companyName: string;
  monthLabel: string;
  model: SummaryScreenModel;
  /** Блоки 8–9; null — замечания или журнал не прочитались, PDF говорит об этом одной строкой. */
  report: SummaryReport | null;
  /**
   * Момент (ISO), на который печатаются решения по замечаниям и от дня которого считается срок
   * возражения. Нет — момент закрытия (`model.signedAt`): так собирается PDF письма. Скачанный
   * файл передаёт момент скачивания. Подпись «кто и когда закрыл» от него не зависит.
   */
  asOf?: string;
};

/** Имя файла вложения. */
export function summaryPdfFileName(month: MonthKey): string {
  return `kepwise-fuel-summary-${month}.pdf`;
}

const WORD_KEY: Record<ColumnWord, string> = {
  running: "fuelSumWordRunning",
  reopened: "fuelSumWordReopened",
  closed_no_summary: "fuelSumWordNoSummary",
  before_start: "fuelSumWordBefore",
  empty: "fuelSumWordEmpty",
};

const DASH = "—";
// В шрифтах отчётов нет «≈» (U+2248): react-pdf рисует вместо него чужой глиф. В PDF оценка
// помечается «~» — то же правило («приблизительно, не точная сумма»), другой знак. Замена
// делается в КАЖДОЙ строке, что печатает PDF: слова словаря — в `t`/`tFormat` ниже, текст
// пользователя (примечание, комментарии, имена, номера) — в `U`. Числа и прочерки «≈» не несут.
const APPROX = "~";
const noApprox = (text: string) => text.split("≈").join(APPROX);
const t = (locale: Locale, key: string) => noApprox(tRaw(locale, key));
const tFormat = (locale: Locale, key: string, vars: Record<string, string | number>) => noApprox(tFormatRaw(locale, key, vars));
/** Слово длиннее этого рвём в любом месте: в колонку страницы одной строкой оно не влезет. */
const LONG_WORD = 24;
const breakLongWord = (word: string): string[] => (Array.from(word).length > LONG_WORD ? Array.from(word) : [word]);

const C = {
  ink: "#111827", muted: "#667085", accent: "#2563eb", rule: "#e5e7eb", panel: "#f4f5f7",
  good: "#15803d", warn: "#b45309", warnInk: "#92400e", warnBg: "#fff7e6", accentBg: "#eff6ff",
  badgeBg: "#fee2e2", badgeInk: "#b91c1c", changedBg: "#fef3c7",
};

const s = StyleSheet.create({
  page: { fontFamily: REPORT_FONT_STACK, fontSize: 8.5, color: C.ink, paddingTop: 24, paddingBottom: 42, paddingHorizontal: 36 },
  brandRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", borderBottomWidth: 0.75, borderBottomColor: C.rule, paddingBottom: 6 },
  brand: { fontSize: 13, fontWeight: 700, color: C.accent },
  brandSection: { fontSize: 8.5, color: C.muted },
  titleRow: { flexDirection: "row", alignItems: "center", marginTop: 8 },
  iconBox: { width: 34, height: 34, borderRadius: 9, backgroundColor: C.accentBg, alignItems: "center", justifyContent: "center", marginRight: 10 },
  titleCol: { flex: 1 },
  kicker: { fontSize: 8.5, color: C.muted },
  title: { fontSize: 18, fontWeight: 700 },
  sub: { fontSize: 9.5, color: C.muted, marginTop: 1 },
  caption: { fontSize: 7.5, color: C.muted, marginTop: 3 },
  noteBox: { borderLeftWidth: 3, borderLeftColor: C.accent, paddingLeft: 9, paddingVertical: 1, marginTop: 12 },
  noteLabel: { fontSize: 7.5, color: C.muted, marginBottom: 2 },
  warnBox: { backgroundColor: C.changedBg, color: C.warn, padding: 7, marginTop: 8, borderRadius: 6 },
  section: { marginTop: 8 },
  h2: { fontSize: 11, fontWeight: 700, marginBottom: 4 },
  tiles: { flexDirection: "row" },
  tile: { flex: 1, backgroundColor: C.panel, padding: 8, borderRadius: 8 },
  tileWarm: { flex: 1, backgroundColor: C.warnBg, padding: 8, borderRadius: 8 },
  tileLabel: { fontSize: 8, color: C.muted, marginBottom: 2 },
  tileLabelWarm: { fontSize: 8, color: C.warnInk, marginBottom: 2 },
  big: { fontSize: 15, fontWeight: 700, marginBottom: 2 },
  bigWarm: { fontSize: 15, fontWeight: 700, marginBottom: 2, color: C.warn },
  small: { fontSize: 7.5, color: C.muted, marginTop: 2 },
  smallWarm: { fontSize: 7.5, color: C.warnInk, marginTop: 2 },
  warn: { color: C.warn },
  row: { flexDirection: "row", borderTopWidth: 0.5, borderTopColor: C.rule },
  th: { fontSize: 7.5, color: C.muted },
  pair: { flexDirection: "row", justifyContent: "space-between", paddingVertical: 1.5, borderBottomWidth: 0.5, borderBottomColor: C.rule },
  person: { paddingVertical: 5, borderBottomWidth: 0.5, borderBottomColor: C.rule },
  personHead: { flexDirection: "row", alignItems: "center" },
  personName: { flex: 1, fontSize: 9.5, fontWeight: 700 },
  badge: { fontSize: 7.5, color: C.muted, marginLeft: 6 },
  pill: { backgroundColor: C.badgeBg, borderRadius: 8, paddingHorizontal: 6, paddingVertical: 1.5, marginLeft: 6 },
  pillText: { fontSize: 7.5, color: C.badgeInk, fontWeight: 700 },
  footer: { position: "absolute", left: 36, right: 36, bottom: 14, flexDirection: "row", justifyContent: "space-between", borderTopWidth: 0.5, borderTopColor: C.rule, paddingTop: 5, fontSize: 7, color: C.muted },
});

/** Колонка топлива, нарисованная контуром (пути значка `fuel` из app-icon): в шрифте эмодзи нет. */
function FuelIcon() {
  return (
    <Svg width={22} height={22} viewBox="0 0 24 24">
      {["M3 22H15", "M4 9H14", "M14 22V4a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v18", "M14 13h2a2 2 0 0 1 2 2v2a2 2 0 0 0 4 0V9.83a2 2 0 0 0-.59-1.42L18 5"].map((d) => (
        <Path key={d} d={d} stroke={C.accent} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" fill="none" />
      ))}
    </Svg>
  );
}

/** Пользовательский текст: длинное слово рвётся, перевод строки сохраняется, «≈» → «~». */
function U({ style, children }: { style?: TextProps["style"]; children: string }) {
  return <Text style={style} hyphenationCallback={breakLongWord}>{noApprox(children)}</Text>;
}

/** Строка «подпись — значение»: значение справа, подпись переносится, под строкой светлая линия. */
function Pair({ label, value, bold }: { label: string; value: string; bold?: boolean }) {
  return (
    <View style={s.pair}>
      <Text style={{ flex: 1, paddingRight: 6 }}>{label}</Text>
      <Text style={bold ? { fontWeight: 700 } : undefined}>{value}</Text>
    </View>
  );
}

function signed(d: number, text: string): string {
  return `${d > 0 ? "+" : d < 0 ? "−" : ""}${text}`;
}

export async function renderMonthSummaryPdf(input: SummaryPdfInput): Promise<Buffer> {
  await prepareReportFonts();
  const { locale, model, timezone } = input;
  const { summary } = model;
  const eur = (n: number) => `${formatNumber(n, locale, 2)} €`;
  const liters = (n: number) => formatNumber(n, locale, 1);
  const int = (n: number) => formatNumber(n, locale, 0);
  const one = (n: number) => formatNumber(n, locale, 1);

  const prevColumn = model.columns[1];
  const prev: MonthSummarySnapshot | null = prevColumn?.column.kind === "snapshot" ? prevColumn.column.summary : null;
  const when = formatDateTime(model.signedAt, timezone, locale);
  const who = model.signedBy ?? t(locale, "fuelFormerEmployee");
  const everyone = [...model.people.shown, ...model.people.hidden];
  const noFills = hasNoFills(summary);
  // Срок возражения сверяем с днём «на момент» в поясе фирмы: у письма это день закрытия (PDF
  // собирается вместе с итогом), у скачанного файла — день скачивания (`input.asOf`).
  const asOf = input.asOf ?? model.signedAt;
  const asOfDay = dateIn(asOf, timezone);

  const doc = (
    <Document title={`${t(locale, "fuelSumTitle")} – ${input.monthLabel} – ${input.companyName}`} creator="KEPwise" producer="KEPwise">
      <Page size="A4" style={s.page}>
        {/* Шапка первой страницы: слева «KEPwise», справа раздел; под ней блок названия. */}
        <View style={s.brandRow}>
          <Text style={s.brand}>KEPwise</Text>
          <Text style={s.brandSection}>{t(locale, "fileNameFuelAudit")}</Text>
        </View>
        <View style={s.titleRow}>
          <View style={s.iconBox}><FuelIcon /></View>
          <View style={s.titleCol}>
            <Text style={s.kicker}>{t(locale, "fuelSumTitle")}</Text>
            <Text style={s.title}>{input.monthLabel}</Text>
            <U style={s.sub}>{input.companyName}</U>
            {model.companyWide && <Text style={s.caption}>{t(locale, "fuelSumCompany")}</Text>}
          </View>
        </View>
        {model.note ? (
          <View style={s.noteBox}>
            <Text style={s.noteLabel}>{t(locale, "fuelSumNoteLabel")}</Text>
            <U>{model.note}</U>
          </View>
        ) : null}
        <U style={[s.caption, { marginTop: 8 }]}>{tFormat(locale, model.collected ? "fuelSumCollectedBy" : "fuelSumClosedBy", { who, date: when })}</U>
        {model.changedDecisions > 0 && (
          <Text style={s.warnBox}>{tFormat(locale, "fuelSumChanged", { n: int(model.changedDecisions) })}</Text>
        )}

        {/* 1. Деньги */}
        {/* Месяц без заправок: одна строка вместо денег и людей. */}
        {noFills ? (
          <View style={s.section}>
            <Text>{t(locale, "fuelSumNoFills")}</Text>
          </View>
        ) : (
          <View style={[s.tiles, s.section]} wrap={false}>
            <SpentTile summary={summary} prev={prev} locale={locale} eur={eur} int={int} />
            <ViolTile summary={summary} locale={locale} eur={eur} liters={liters} int={int} />
            <OverTile summary={summary} locale={locale} eur={eur} liters={liters} int={int} />
          </View>
        )}

        {/* 2. Месяцы рядом */}
        <MonthsTable model={model} locale={locale} eur={eur} int={int} />

        {/* 3. С кем говорить */}
        {!noFills && (
        <View style={s.section}>
          {/* Пустой элемент до заголовка: minPresenceAhead работает, только если перед ним что-то есть. */}
          <View />
          <Text style={s.h2} minPresenceAhead={80}>{t(locale, "fuelSumPeopleTitle")}</Text>
          {everyone.length === 0 ? (
            <Text>{t(locale, "fuelSumNoViol")}</Text>
          ) : (
            <>
              <Text style={[s.caption, { marginBottom: 4, marginTop: 0 }]}>{t(locale, "fuelSumPeopleHint")}</Text>
              {model.prevMissingNote && <Text style={[s.caption, { marginBottom: 4, marginTop: 0 }]}>{t(locale, "fuelSumPrevMissing")}</Text>}
              {everyone.map((l) => (
                <PersonBlock key={l.key} line={l} locale={locale} eur={eur} liters={liters} int={int} />
              ))}
              {/* Комментарии и решения этих людей — в блоке 8; без него ссылаться некуда. */}
              {input.report && <Text style={[s.caption, { marginTop: 4 }]}>{t(locale, "fuelRepPeopleHint")}</Text>}
            </>
          )}
        </View>
        )}

        {/* 4. Чем кончился аудит */}
        <Outcome summary={summary} locale={locale} int={int} />

        {/* 5. Расход парка */}
        <Fleet model={model} prev={prev} locale={locale} int={int} one={one} />

        {/* 6. Данные и хвосты */}
        <Data summary={summary} today={asOfDay} locale={locale} int={int} />

        {/* 8–9. Полный отчёт: замечания с решениями и журнал месяца. */}
        {input.report && (
          <>
            <Findings report={input.report} locale={locale} timezone={timezone} asOf={asOf} int={int} />
            <Journal rows={input.report.journal} locale={locale} timezone={timezone} plates={input.report.plates} />
          </>
        )}

        {/* Конец PDF: оговорка «действителен на момент закрытия» — один раз, в самом конце. Замечания
            или журнал не прочитались — перед ней, в той же строке, одна фраза об этом вместо неполного
            списка (одной строкой: итог без блоков 8–9 по-прежнему умещается на страницу). */}
        <View style={{ flexDirection: "row", flexWrap: "wrap", marginTop: input.report ? 10 : 4 }} wrap={false}>
          {!input.report && <Text style={[s.small, s.warn, { marginTop: 0 }]}>{t(locale, "fuelRepFailed")}</Text>}
          {!input.report && <Text style={[s.small, { marginTop: 0, marginHorizontal: 5 }]}>·</Text>}
          <Text style={[s.small, { marginTop: 0 }]}>{t(locale, "fuelSumPdfFooter")}</Text>
        </View>

        {/* Подвал каждой страницы (всегда одна строка: длинное имя фирмы обрезается «…», а не заезжает на текст; отступ страницы снизу выше подвала): слева «KEPwise · итог · месяц · фирма», справа «стр. X из Y». */}
        <View style={s.footer} fixed>
          <U style={{ flex: 1, paddingRight: 8, maxLines: 1, textOverflow: "ellipsis" }}>{`KEPwise · ${t(locale, "fuelSumTitle")} · ${input.monthLabel} · ${input.companyName}`}</U>
          {/* Узел с render — без lineHeight: react-pdf 4.9 иначе выбрасывает текст (см. render/pdf.tsx). */}
          <Text render={({ pageNumber, totalPages }) => tFormat(locale, "rptPageOf", { n: pageNumber, total: totalPages })} />
        </View>
      </Page>
    </Document>
  );
  return renderToBuffer(doc);
}

type Fmt = { eur: (n: number) => string; liters: (n: number) => string; int: (n: number) => string };

function SpentTile({ summary, prev, locale, eur, int }: { summary: MonthSummarySnapshot; prev: MonthSummarySnapshot | null; locale: Locale } & Pick<Fmt, "eur" | "int">) {
  const m = summary.money;
  const d = prev ? deltaOf(m.spentNet, prev.money.spentNet) : null;
  const source = m.priceSource === "invoice" ? "fuelSumSrcInvoice" : m.priceSource === "contract" ? "fuelSumSrcContract" : m.priceSource === "mixed" ? "fuelSumSrcMixed" : null;
  return (
    <View style={[s.tile, { marginRight: 6 }]}>
      <Text style={s.tileLabel}>{t(locale, "fuelSumSpent")}</Text>
      <Text style={s.big}>{eur(m.spentNet)}</Text>
      {d !== null && (
        <Text>
          {d === 0 ? t(locale, "fuelSumVsPrevSame") : tFormat(locale, d < 0 ? "fuelSumVsPrevLess" : "fuelSumVsPrevMore", { delta: eur(Math.abs(d)) })}
        </Text>
      )}
      <Text style={s.small}>{`${t(locale, "fuelSumSpentHint")}${source ? ` · ${t(locale, source)}` : ""}`}</Text>
      {m.unpricedFills > 0 && <Text style={[s.small, s.warn]}>{tFormat(locale, "fuelSumUnpriced", { n: int(m.unpricedFills) })}</Text>}
    </View>
  );
}

function ViolTile({ summary, locale, eur, liters, int }: { summary: MonthSummarySnapshot; locale: Locale } & Fmt) {
  const m = summary.money;
  const none = summary.counts.violations === 0 && m.violationFills === 0;
  // Спокойный месяц — нейтральная плитка как «Потрачено», строка состояния зелёная (тон — из `tileTones`).
  const calm = tileTones(summary).violations === "calm";
  return (
    <View style={[calm ? s.tile : s.tileWarm, { marginRight: 6 }]}>
      <Text style={calm ? s.tileLabel : s.tileLabelWarm}>{t(locale, "fuelSumViol")}</Text>
      <Text style={calm ? s.big : s.bigWarm}>{eur(m.violationNet)}</Text>
      <Text style={{ color: calm ? C.good : C.warnInk }}>
        {none ? t(locale, "fuelSumNoViol") : tFormat(locale, "fuelSumViolLine", { fills: int(m.violationFills), liters: liters(m.violationLiters), people: int(summary.counts.peopleWithViolations) })}
      </Text>
      {m.violationUnpricedFills > 0 && (
        <Text style={s.smallWarm}>{tFormat(locale, "fuelSumViolUnpriced", { n: int(m.violationUnpricedFills) })}</Text>
      )}
      <Text style={s.smallWarm}>{t(locale, "fuelSumViolHint")}</Text>
    </View>
  );
}

function OverTile({ summary, locale, eur, liters, int }: { summary: MonthSummarySnapshot; locale: Locale } & Fmt) {
  const over = summary.money.overNorm;
  const hasOver = over.liters > 0 || over.vehicles > 0;
  const calm = tileTones(summary).overspend === "calm";
  return (
    <View style={calm ? s.tile : s.tileWarm}>
      <Text style={calm ? s.tileLabel : s.tileLabelWarm}>{t(locale, "fuelSumOver")}</Text>
      {/* Оценка — всегда с «≈», нет оценки — прочерк; к точной сумме нарушений не добавляется. */}
      <Text style={calm ? s.big : s.bigWarm}>{over.estimateEur !== null ? `${APPROX} ${eur(over.estimateEur)}` : DASH}</Text>
      <Text style={{ color: calm ? C.good : C.warnInk }}>{hasOver ? tFormat(locale, "fuelSumOverLine", { liters: liters(over.liters), vehicles: int(over.vehicles) }) : t(locale, "fuelSumOverNone")}</Text>
      <Text style={s.smallWarm}>{t(locale, "fuelSumOverHint")}</Text>
      {hasOver && over.estimateEur === null && <Text style={s.smallWarm}>{t(locale, "fuelSumOverNoPrice")}</Text>}
      {over.estimateEur !== null && over.unpricedFindings > 0 && (
        <Text style={s.smallWarm}>{tFormat(locale, "fuelSumOverUnpriced", { n: int(over.unpricedFindings) })}</Text>
      )}
    </View>
  );
}

function MonthsTable({ model, locale, eur, int }: { model: SummaryScreenModel; locale: Locale } & Pick<Fmt, "eur" | "int">) {
  const med = (n: number | null, estimated: boolean) => (n === null ? DASH : `${estimated ? `${APPROX} ` : ""}${formatNumber(n, locale, 1)}`);
  const unitKey = model.summary.fleet.product === "electric" ? "fuelKwhPer100" : "fuelPer100";
  const rows: { key: string; label: string; value: (x: MonthSummarySnapshot) => number | null; show: (x: MonthSummarySnapshot) => string; digits: number }[] = [
    { key: "spent", label: t(locale, "fuelSumSpent"), value: (x) => x.money.spentNet, show: (x) => eur(x.money.spentNet), digits: 2 },
    { key: "viol", label: t(locale, "fuelSumViol"), value: (x) => x.money.violationNet, show: (x) => eur(x.money.violationNet), digits: 2 },
    { key: "count", label: t(locale, "fuelSumRowCount"), value: (x) => x.counts.violations, show: (x) => int(x.counts.violations), digits: 0 },
    { key: "people", label: t(locale, "fuelSumRowPeople"), value: (x) => x.counts.peopleWithViolations, show: (x) => int(x.counts.peopleWithViolations), digits: 0 },
    { key: "median", label: `${t(locale, "fuelSumRowMedian")}, ${t(locale, unitKey)}`, value: (x) => x.fleet.median, show: (x) => med(x.fleet.median, x.fleet.estimated), digits: 1 },
  ];
  // Слева направо — от старого к новому; разница — к прошлому месяцу, и только если снимки у обоих.
  const cols = [...model.columns].reverse();
  const prevCol = model.columns[1];
  const prevSnap = prevCol?.column.kind === "snapshot" ? prevCol.column.summary : null;
  const cur = model.columns[0].column;
  const curSnap = cur.kind === "snapshot" ? cur.summary : null;
  const cell = { width: 66, textAlign: "right" as const, paddingVertical: 2 };
  return (
    <View style={s.section} wrap={false}>
      <Text style={s.h2}>{t(locale, "fuelSumMonthsTitle")}</Text>
      <View style={{ flexDirection: "row" }}>
        <Text style={[s.th, { flex: 1, paddingVertical: 3 }]}>{t(locale, "fuelSumMetric")}</Text>
        {cols.map((c, i) => (
          <Text key={c.month} style={[cell, { fontSize: 7.5, fontWeight: i === cols.length - 1 ? 700 : 400, color: i === cols.length - 1 ? C.ink : C.muted }]}>
            {monthShortLabel(c.month, locale)}
          </Text>
        ))}
        <Text style={[s.th, cell]}>{prevCol ? t(locale, "fuelSumDeltaCol") : ""}</Text>
      </View>
      {rows.map((r, ri) => {
        const d = curSnap && prevSnap ? deltaOf(r.value(curSnap), r.value(prevSnap)) : null;
        return (
          <View key={r.key} style={s.row}>
            <Text style={{ flex: 1, paddingVertical: 3, paddingRight: 4 }}>{r.label}</Text>
            {cols.map((c, i) => {
              const isCur = i === cols.length - 1;
              const style = [cell, isCur ? { fontWeight: 700 as const, backgroundColor: C.panel } : { color: C.muted }];
              if (c.column.kind === "snapshot") return <Text key={c.month} style={style}>{r.show(c.column.summary)}</Text>;
              // Слово колонки — в первой строке, дальше прочерки: одно слово на месяц, а не пять.
              return <Text key={c.month} style={[...style, { fontSize: 7 }]}>{ri === 0 ? t(locale, WORD_KEY[c.column.word]) : DASH}</Text>;
            })}
            <Text style={[cell, d === null ? { color: C.muted } : { color: d < 0 ? C.good : d > 0 ? C.warn : C.muted }]}>
              {d === null ? DASH : d === 0 ? "0" : signed(d, formatNumber(Math.abs(d), locale, r.digits))}
            </Text>
          </View>
        );
      })}
    </View>
  );
}

function PersonBlock({ line, locale, eur, liters, int }: { line: PersonLine; locale: Locale } & Fmt) {
  const { title, sub } = personTitle(line, (key, vars) => (vars ? tFormat(locale, key, vars) : t(locale, key)));
  return (
    // Блок человека — имя, значки, карты и номера, строка с числами — не режем пополам.
    // Комментарии аудитора здесь не печатаются: они у самих замечаний, в блоке «Замечания и решения».
    <View style={s.person} wrap={false}>
      <View style={s.personHead}>
        <U style={s.personName}>{title}</U>
        {line.former && <Text style={s.badge}>{t(locale, "fuelSumFormer")}</Text>}
        {line.streak >= 2 && (
          <View style={s.pill}>
            <Text style={s.pillText}>{tFormat(locale, "fuelSumStreak", { n: int(line.streak) })}</Text>
          </View>
        )}
      </View>
      {sub ? <U style={s.small}>{sub}</U> : null}
      <Text style={{ marginTop: 2 }}>
        {tFormat(locale, "fuelSumPersonLine", { n: int(line.violations), liters: liters(line.liters), eur: eur(line.netEur) })}
      </Text>
    </View>
  );
}

function Outcome({ summary, locale, int }: { summary: MonthSummarySnapshot; locale: Locale } & Pick<Fmt, "int">) {
  const o = summary.outcome;
  const total = o.ok + o.wrongVehicle + o.violation;
  return (
    <View style={s.section} wrap={false}>
      <Text style={s.h2}>{t(locale, "fuelSumOutcomeTitle")}</Text>
      {total === 0 ? (
        <Text>{t(locale, "fuelSumOutcomeNone")}</Text>
      ) : (
        <>
          <Pair label={t(locale, "fuelSumOutcomeTotal")} value={int(total)} bold />
          {/* Слова решений — те же ключи, что у кнопок решения на экране. */}
          <Pair label={t(locale, "fuelVerdictOk")} value={int(o.ok)} />
          <Pair label={t(locale, "fuelVerdictWrongVehicle")} value={int(o.wrongVehicle)} />
          <Pair label={t(locale, "fuelVerdictViolation")} value={int(o.violation)} />
          {o.byRule.length > 0 && (
            <View style={{ marginTop: 4 }}>
              <Text style={s.small}>{t(locale, "fuelSumByRule")}</Text>
              {o.byRule.map((r) => (
                <Pair key={r.key} label={noApprox(byRuleLabel(locale, r.key))} value={int(r.n)} />
              ))}
            </View>
          )}
        </>
      )}
    </View>
  );
}

function Fleet({ model, prev, locale, int, one }: { model: SummaryScreenModel; prev: MonthSummarySnapshot | null; locale: Locale; one: (n: number) => string } & Pick<Fmt, "int">) {
  const f = model.summary.fleet;
  const unitKey = f.product === "electric" ? "fuelKwhPer100" : "fuelPer100";
  const delta = (cur: number | null, before: number | null | undefined) => {
    const d = deltaOf(cur, before ?? null);
    return d === null ? "" : `  ${d === 0 ? "0" : signed(d, formatNumber(Math.abs(d), locale, 1))}`;
  };
  const val = (n: number | null) => (n === null ? DASH : `${f.estimated ? `${APPROX} ` : ""}${one(n)}`);
  const noData = fleetNoDataText(model.summary, (key, vars) => (vars ? tFormat(locale, key, vars) : t(locale, key)), int);
  if (noData !== null) {
    return (
      <View style={s.section} wrap={false}>
        <Text style={s.h2}>{t(locale, "fuelSumFleetTitle")}</Text>
        <Text>{noData}</Text>
      </View>
    );
  }
  return (
    <View style={s.section} wrap={false}>
      <Text style={s.h2}>{t(locale, "fuelSumFleetTitle")}</Text>
      <Pair label={t(locale, "fuelSumFleetAll")} value={`${f.median === null ? DASH : val(f.median)}${prev ? delta(f.median, prev.fleet.median) : ""}`} bold />
      {f.groups.map((g) => (
        <Pair
          key={g.key}
          label={tFormat(locale, "fuelSumFleetGroup", { name: `${g.make} ${g.model}`.trim(), n: int(g.size) })}
          value={`${val(g.median)}${delta(g.median, model.fleetPrev.get(g.key))}`}
        />
      ))}
      {f.groups.length > 0 && <Text style={s.small}>{tFormat(locale, "fuelSumFleetHint", { unit: t(locale, unitKey) })}</Text>}
      {f.estimated && <Text style={s.small}>{t(locale, "fuelSumFleetEstimated")}</Text>}
    </View>
  );
}

function Data({ summary, today, locale, int }: { summary: MonthSummarySnapshot; today: string; locale: Locale } & Pick<Fmt, "int">) {
  const d = summary.data;
  // Календарная дата без сдвига пояса: полдень UTC выводится в UTC.
  const day = (iso: string) => formatDate(`${iso}T12:00:00Z`, "UTC", locale);
  const items: { key: string; warn: boolean; text: string }[] = [];
  if (d.objectionDeadline) {
    items.push({ key: "obj", warn: false, text: objectionText(d.objectionDeadline, today, (key, vars) => (vars ? tFormat(locale, key, vars) : t(locale, key)), day).text });
  }
  if (d.noConsumption > 0) items.push({ key: "noc", warn: true, text: tFormat(locale, "fuelSumNoConsumption", { n: int(d.noConsumption) }) });
  if (d.kmReadings > 0) items.push({ key: "kmr", warn: true, text: tFormat(locale, "fuelSumKmReadings", { n: int(d.kmReadings) }) });
  if (d.kmPlanGapVehicles > 0) items.push({ key: "kmp", warn: true, text: tFormat(locale, "fuelSumKmPlan", { n: int(d.kmPlanGapVehicles) }) });
  if (d.manualBound > 0) items.push({ key: "man", warn: true, text: tFormat(locale, "fuelSumManual", { n: int(d.manualBound) }) });
  const HALF_KEY = { matches: "fuelSumHalfMatches", accepted: "fuelSumHalfAccepted", no_invoice_accepted: "fuelSumHalfNoInvoice", not_reconciled: "fuelSumHalfNotReconciled", open: "fuelSumHalfOpen" } as const;
  for (const h of d.halves) {
    items.push({ key: `half${h.half}`, warn: h.state === "open", text: tFormat(locale, HALF_KEY[h.state], { half: t(locale, h.half === 1 ? "fuelHalfFirst" : "fuelHalfSecond") }) });
  }
  return (
    <View style={s.section} wrap={false}>
      <Text style={s.h2}>{t(locale, "fuelSumDataTitle")}</Text>
      {items.map((i) => (
        <View key={i.key} style={{ flexDirection: "row", marginBottom: 1.5 }}>
          <Text style={{ width: 10, color: i.warn ? C.warn : C.muted }}>•</Text>
          <Text style={{ flex: 1 }}>{i.text}</Text>
        </View>
      ))}
    </View>
  );
}

// ── Полный отчёт: блоки 8 «Замечания и решения» и 9 «Журнал месяца» ─────────────

/** Плашка решения: слова — те же ключи, что у кнопок решения; цвета — из палитры файла. */
const VERDICT_BADGE: Record<FindingVerdict, { key: string; bg: string; ink: string }> = {
  violation: { key: "fuelVerdictViolation", bg: C.badgeBg, ink: C.badgeInk },
  open: { key: "fuelRepNoDecision", bg: C.panel, ink: C.muted },
  wrong_vehicle: { key: "fuelVerdictWrongVehicle", bg: C.warnBg, ink: C.warnInk },
  ok: { key: "fuelVerdictOk", bg: C.panel, ink: C.good },
};

const r = StyleSheet.create({
  divider: { marginTop: 18, paddingTop: 12, borderTopWidth: 1, borderTopColor: C.rule },
  headRow: { flexDirection: "row", alignItems: "baseline", marginBottom: 2 },
  count: { fontSize: 9, color: C.muted, marginLeft: 6 },
  block: { marginTop: 8 },
  blockHead: { flexDirection: "row", alignItems: "center", paddingVertical: 3, borderBottomWidth: 0.75, borderBottomColor: C.ink },
  blockName: { flex: 1, fontSize: 9.5, fontWeight: 700 },
  item: { paddingVertical: 4, borderBottomWidth: 0.5, borderBottomColor: C.rule },
  itemHead: { flexDirection: "row", alignItems: "flex-start" },
  rule: { flex: 1, fontWeight: 700, paddingRight: 6 },
  verdict: { borderRadius: 6, paddingHorizontal: 5, paddingVertical: 1, fontSize: 7, fontWeight: 700 },
  meta: { fontSize: 7.5, color: C.muted, marginTop: 1.5 },
  comment: { marginTop: 2, paddingLeft: 6, borderLeftWidth: 1.5, borderLeftColor: C.rule },
  event: { paddingVertical: 3, borderBottomWidth: 0.5, borderBottomColor: C.rule },
});

/** Дата или период замечания: дата заправки, иначе один день периода, иначе «с – по». */
function whenText(f: ReportRow["finding"], fmt: FindingFormat): string {
  const d = f.details as Record<string, unknown> | null;
  const day = typeof d?.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d.date) ? d.date : null;
  if (day) return [fmt.date(day), typeof d?.time === "string" ? d.time : ""].filter(Boolean).join(" ");
  const from = f.period_from;
  const to = f.period_to ?? from;
  if (!from) return "";
  return from === to ? fmt.date(from) : `${fmt.date(from)} – ${fmt.date(to as string)}`;
}

function FindingItem({ row, locale, fmt, former }: { row: ReportRow; locale: Locale; fmt: FindingFormat; former: string }) {
  const f = row.finding;
  // Та же фраза, что на карточке замечания, и та же вторая строка, что в выгрузке Excel.
  const text = findingText({ rule: f.rule, severity: f.severity, details: f.details ?? {} }, fmt);
  const second = secondLine(text, { canEditFlexNorm: false }).map((p) => tFormat(locale, p.key, p.values)).join(" · ");
  const badge = VERDICT_BADGE[row.verdict];
  const meta = [whenText(f, fmt), row.plate, row.card].filter(Boolean).join(" · ");
  const who = row.decidedBy === "former" ? former : row.decidedBy;
  const decided = row.decidedAt ? (who ? tFormat(locale, "fuelVerdictSigned", { who, date: fmt.dateTime(row.decidedAt) }) : fmt.dateTime(row.decidedAt)) : "";
  // Узлов в строке — минимум: на сотнях замечаний вёрстка react-pdf растёт с их числом.
  return (
    // Строка замечания не рвётся между страницами.
    <View style={r.item} wrap={false}>
      <View style={r.itemHead}>
        <Text style={r.rule}>{t(locale, ruleNameKey(f))}</Text>
        <Text style={[r.verdict, { backgroundColor: badge.bg, color: badge.ink }]}>{t(locale, badge.key)}</Text>
      </View>
      <U>{tFormat(locale, text.key, text.values)}</U>
      {/* Подробность расчёта, дата · машина · карта — мелкой строкой (той же, что в выгрузке Excel). */}
      {second || meta ? <U style={r.meta}>{[second, meta].filter(Boolean).join("\n")}</U> : null}
      {row.comment ? <U style={r.comment}>{tFormat(locale, "fuelSumComment", { text: row.comment })}</U> : null}
      {decided ? <U style={r.meta}>{decided}</U> : null}
    </View>
  );
}

function FindingBlock({ block, locale, fmt, former }: { block: ReportBlock; locale: Locale; fmt: FindingFormat; former: string }) {
  const { title, sub } = personTitle(block.line, (key, vars) => (vars ? tFormat(locale, key, vars) : t(locale, key)));
  const [first, ...rest] = block.rows;
  // «В порядке» без комментария при мягком пределе — одной строкой в конце блока.
  const okLine = block.okHidden > 0 ? <Text style={[r.meta, { paddingVertical: 3 }]}>{tFormat(locale, "fuelRepOkHidden", { n: int0(locale, block.okHidden) })}</Text> : null;
  // Блок — фрагмент, а не обёртка: строки встают прямо на страницу. Вложенный высокий View
  // react-pdf делит постранично заново на каждой странице — на сотнях строк это секунды.
  return (
    <>
      {/* Заголовок человека не остаётся один внизу страницы: он скреплён с первой строкой. */}
      <View style={r.block} wrap={false}>
        <View style={r.blockHead}>
          <U style={r.blockName}>{title}</U>
          {block.line.former && <Text style={s.badge}>{t(locale, "fuelSumFormer")}</Text>}
          <Text style={s.badge}>{int0(locale, block.rows.length + block.okHidden)}</Text>
        </View>
        {sub ? <U style={s.small}>{sub}</U> : null}
        {first ? <FindingItem row={first} locale={locale} fmt={fmt} former={former} /> : okLine}
      </View>
      {rest.map((row) => (
        <FindingItem key={row.finding.id} row={row} locale={locale} fmt={fmt} former={former} />
      ))}
      {first ? okLine : null}
    </>
  );
}

/** Виды подсказок без решения: «нет цены 800, не задан бак 12», не больше пяти, остальное — «и другие N». */
const HINT_KINDS = 5;
function hintKinds(report: SummaryReport, locale: Locale, int: (n: number) => string): string {
  // Название вида стоит посреди фразы: со строчной (кроме немецкого — там существительные с заглавной).
  const name = (key: string) => {
    const text = t(locale, key);
    return locale === "de" ? text : text.charAt(0).toLocaleLowerCase(locale) + text.slice(1);
  };
  const shown = report.infoByRule.slice(0, HINT_KINDS).map((k) => `${name(k.key)} ${int(k.n)}`);
  const rest = report.infoByRule.slice(HINT_KINDS).reduce((a, k) => a + k.n, 0);
  if (rest > 0) shown.push(tFormat(locale, "fuelRepKindsMore", { n: int(rest) }));
  return shown.join(", ");
}

/** Строка «Без решения» под заголовком блока 8: подсказки числом по видам, остальные — откуда они. */
function openLine(report: SummaryReport, locale: Locale, int: (n: number) => string): string | null {
  if (report.open === 0) return null;
  if (report.openInfo === 0) return tFormat(locale, "fuelRepOpenLate", { n: int(report.open) });
  const kinds = hintKinds(report, locale, int);
  return report.open === report.openInfo
    ? tFormat(locale, "fuelRepOpenInfo", { n: int(report.open), kinds })
    : tFormat(locale, "fuelRepOpenMixed", { n: int(report.open), m: int(report.openInfo), kinds });
}

const int0 = (locale: Locale, n: number) => formatNumber(n, locale, 0);

/** Формат фразы замечания в языке PDF: числа, календарные даты и моменты в поясе фирмы. */
function pdfFormat(locale: Locale, timezone: string): FindingFormat {
  return {
    num: (value: number, digits = 0) => formatNumber(value, locale, digits),
    // Календарная дата: полдень UTC, иначе пояс сдвинет её на сутки (как на карточке).
    date: (iso: string) => (iso ? formatDate(`${iso.slice(0, 10)}T12:00:00Z`, timezone, locale) : ""),
    dateTime: (iso: string) => (iso ? formatDateTime(iso, timezone, locale) : ""),
    label: (key: string) => t(locale, key),
  };
}

function Findings({ report, locale, timezone, asOf, int }: { report: SummaryReport; locale: Locale; timezone: string; asOf: string } & Pick<Fmt, "int">) {
  const fmt = pdfFormat(locale, timezone);
  const former = t(locale, "fuelFormerEmployee");
  const open = openLine(report, locale, int);
  return (
    <>
      {/* Сразу за итогом, через черту во всю ширину: дальше — подробности для того, у кого остались
          вопросы. Заголовок с подписями не остаётся один внизу страницы. Строки замечаний — прямо на
          странице, без общей обёртки (см. FindingBlock). */}
      <View />
      <View style={r.divider} minPresenceAhead={120}>
        <View style={r.headRow}>
          <Text style={s.h2}>{t(locale, "fuelRepTitle")}</Text>
          <Text style={r.count}>{int(report.printed)}</Text>
        </View>
        {/* Решения — на момент сборки файла: у письма он совпадает с закрытием, у скачанного файла
            это момент скачивания (`asOf`), а не закрытия. */}
        <Text style={s.caption}>{tFormat(locale, "fuelRepAsOf", { date: formatDateTime(asOf, timezone, locale) })}</Text>
        {open && <Text style={s.caption}>{open}</Text>}
        {report.gone > 0 && <Text style={s.caption}>{tFormat(locale, "fuelRepGone", { n: int(report.gone) })}</Text>}
        {report.softCapped && <Text style={s.caption}>{t(locale, "fuelRepSoftCap")}</Text>}
        {report.printed === 0 && report.blocks.length === 0 && <Text style={s.section}>{t(locale, "fuelSumOutcomeNone")}</Text>}
      </View>
      {report.blocks.map((b) => <FindingBlock key={b.key} block={b} locale={locale} fmt={fmt} former={former} />)}
      {/* Жёсткий предел: честно — сколько напечатано из скольких. */}
      {report.hardCap && (
        <Text style={[s.section, s.warn]}>{tFormat(locale, "fuelRepHardCap", { shown: int(report.hardCap.shown), total: int(report.hardCap.total) })}</Text>
      )}
    </>
  );
}

function Journal({ rows, locale, timezone, plates }: { rows: readonly ReportJournalRow[]; locale: Locale; timezone: string; plates: ReadonlyMap<string, string> }) {
  return (
    <View style={[s.section, { marginTop: 14 }]}>
      <View />
      <View style={r.headRow} minPresenceAhead={40}>
        <Text style={s.h2}>{t(locale, "fuelJournalTitle")}</Text>
        <Text style={r.count}>{int0(locale, rows.length)}</Text>
      </View>
      {rows.length === 0 ? (
        <Text>{t(locale, "fuelJournalEmpty")}</Text>
      ) : (
        // Старые сверху: журнал читают как историю месяца. Слова — те же, что в ленте на экране.
        rows.map(({ event, system, actor }) => {
          const line = journalEventText(locale, event, plates);
          const who = system ? t(locale, "fuelJournalSystem") : (actor ?? t(locale, "fuelFormerEmployee"));
          return (
            <View key={event.id} style={r.event} wrap={false}>
              <Text style={{ fontWeight: 700 }}>{noApprox(line.title)}</Text>
              {line.extra ? <U>{line.extra}</U> : null}
              <U style={r.meta}>{tFormat(locale, "fuelVerdictSigned", { who, date: formatDateTime(event.created_at, timezone, locale) })}</U>
            </View>
          );
        })
      )}
    </View>
  );
}
