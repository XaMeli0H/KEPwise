// src/lib/reports/unfallbericht/document.tsx — раскладка синего бланка.
//
// ПОЧЕМУ СВОЙ ДОКУМЕНТ, А НЕ ReportDocument. Общий рендерер
// (`src/lib/reports/render/pdf.tsx`) собирает НЕЙТРАЛЬНЫЙ отчёт из блоков
// (плитки, таблицы, хронология) и про бланк ничего не знает. Unfallbericht —
// не отчёт, а форма с фиксированными номерами разделов 1–15 и двумя колонками
// A/B; выразить её блоками значит получить документ, который страховая не
// узнает. Общее берём: шрифты (Noto Sans — иначе нет умлаутов), растеризацию
// эскиза, подготовку подписи.
//
// ЯЗЫК — ВСЕГДА НЕМЕЦКИЙ, язык интерфейса ни при чём (спек § 5.3, как у
// выгрузок): бланк читает немецкая страховая. Тексты бланка — КОНСТАНТЫ здесь,
// а НЕ ключи i18n: переводить их незачем, и попадание в словарь означало бы,
// что однажды кто-то их переведёт.
//
// Только React: ни базы, ни хранилища, ни часовых поясов. Всё, что надо
// посчитать и отформатировать, приходит готовыми строками из build-server.ts.
import React from "react";
import { Document, Page, StyleSheet, Text, View, Image } from "@react-pdf/renderer";
import { REPORT_FONT_STACK } from "@/lib/reports/render/fonts";
import type { AccidentFault } from "@/types/database";

/**
 * Разделы 3 (Verletzte) и 4 (Sachschaden außer an A/B) мы НЕ собираем: полей
 * под них спек § 5.1 не заводит. Печатаем «keine Angabe», а не «nein»:
 * «пострадавших нет» — утверждение, которого мы не проверяли, и в документе
 * для страховой оно было бы ложью. Завести поля — кандидат в фазу 3.
 */
export const NOT_COLLECTED = "keine Angabe";

/** Подписи второй стороны нет — так и пишем (решение владельца 20.09, спек § 5.3). */
export const NO_OTHER_SIGNATURE = "Unterschrift der Gegenseite liegt nicht vor";

/** Пустое поле бланка. Не «—» ради красоты: так его видит человек на бумаге. */
const EMPTY = "—";

/**
 * Подпись строки «вся панель» под эскизом (раздел 13): метки `mark_kind =
 * 'zone'` (легаси-формат старых замеров, без геометрии) схема кузова не
 * рисует, и без этой строки эскиз выглядел бы пустым при повреждении, которое
 * раздел 10/11 уже назвал текстом (решение владельца 20.09). Константа, не
 * ключ i18n — по той же причине, что и остальной текст бланка (см. шапку
 * файла): страховая читает бланк по-немецки независимо от языка интерфейса.
 */
const ZONE_MARKS_LABEL = "Ganzflächige Markierungen:";

/** Вина по-немецки — три слова бланка, не ключи словаря (см. шапку). */
export const FAULT_TEXT: Record<AccidentFault, string> = {
  ours: "Unser Fahrer",
  third_party: "Gegenseite",
  unknown: "Nicht geklärt",
};

/** Подпись одной стороны: PNG из бакета плюс кто и когда подписал. */
export interface UnfallberichtSignature {
  png: Buffer;
  signerName: string;
  signedAt: string;
}

/** Колонка бланка: Fahrzeug A (наша машина) или Fahrzeug B (вторая сторона). */
export interface UnfallberichtSide {
  /** Заголовок колонки: «Fahrzeug A» / «Fahrzeug B». */
  title: string;
  /** 6 — Versicherungsnehmer / Halter. */
  holderName: string;
  holderAddress: string;
  /** 7 — Fahrzeug. */
  vehicleMakeModel: string;
  vehiclePlate: string;
  /** 8 — Versicherungsgesellschaft. */
  insurer: string;
  policyNumber: string;
  /** Selbstbeteiligung — снимок на момент ДТП; у стороны B её не бывает. */
  deductible: string | null;
  /** 9 — Fahrer. */
  driverName: string;
  /** 10–11 — Schadenstellen / sichtbare Schäden: подписи панелей и типов. */
  damagePoints: string[];
  /** 15 — Unterschrift. */
  signature: UnfallberichtSignature | null;
}

/** Эскиз одного вида кузова с отметками — уже растеризованный PNG. */
export interface UnfallberichtSketch {
  /** Подпись вида по-немецки: Vorne / Hinten / Links / Rechts / Oben. */
  label: string;
  png: Buffer;
}

/** Снимок ДТП в приложении (185): уменьшенный JPEG и готовая подпись. */
export interface UnfallberichtPhoto {
  jpeg: Buffer;
  /** «Fahrzeug B · aufgenommen 26.09.2026 08:41» — собрал build-server. */
  caption: string;
}

/** Заголовок приложения со снимками — константа бланка, не ключ словаря (см. шапку). */
export const PHOTOS_TITLE = "Anlage: Fotos vom Unfallort";

/**
 * Отметка «Фото нет» в приложении (185, решение владельца 26.09): страховая
 * видит, ПОЧЕМУ снимков нет, словами человека, а не пустоту. Ярлык по-немецки
 * — бланк немецкий всегда; причина — как её записали.
 */
export function noPhotosText(reason: string): string {
  return `Keine Fotos: ${reason}`;
}

/**
 * Что печатать приложением после раздела 15: снимки, отметку «Фото нет» или
 * ничего (старое ДТП со снимками до 185 собрать уже нельзя без одного из двух).
 */
export function photoAnnex(data: Pick<UnfallberichtData, "photos" | "photosOmitted" | "noPhotosReason">):
  "photos" | "no_photos" | null {
  if (data.photos.length > 0 || data.photosOmitted > 0) return "photos";
  if (data.noPhotosReason) return "no_photos";
  return null;
}

/** Строка про снимки, не вошедшие в бланк (потолок числа и объёма). */
export function photosOmittedText(n: number): string {
  return `${n} weitere${n === 1 ? "s" : ""} Foto${n === 1 ? "" : "s"} in KEPwise hinterlegt`;
}

export interface UnfallberichtData {
  /** Колонтитул: госномер нашей машины. */
  plate: string;
  /** 1 — Datum des Unfalls: дата и время в поясе фирмы. */
  occurredDate: string;
  occurredTime: string;
  /** 2 — Ort. */
  locationText: string;
  /** Координаты отдельной строкой, если телефон их дал. */
  coords: string | null;
  /** 5 — Zeugen. */
  witnesses: { name: string; contact: string }[];
  /** 12 — Unfallumstände. */
  description: string;
  fault: AccidentFault;
  /** 13 — Unfallskizze. */
  sketches: UnfallberichtSketch[];
  /**
   * Метки «вся панель» (`mark_kind = 'zone'`) этого ДТП — уже готовые строки
   * «Ansicht · Bauteil · Schaden» по-немецки. Печатаются под эскизом отдельно
   * от `sketches`, потому что схема их не рисует вовсе (см. `ZONE_MARKS_LABEL`).
   */
  zoneMarks: string[];
  /**
   * Снимки ДТП — приложением после раздела 15 (185). Не больше потолка
   * (MAX_REPORT_PHOTOS и байтовый бюджет), остальные — числом `photosOmitted`.
   */
  photos: UnfallberichtPhoto[];
  photosOmitted: number;
  /** Причина отметки «Фото нет», когда снимков нет вовсе; иначе `null`. */
  noPhotosReason: string | null;
  /** 14 — Bemerkungen. */
  policeCalled: boolean;
  policeCaseNumber: string;
  note: string;
  a: UnfallberichtSide;
  b: UnfallberichtSide;
  /** Фирма и момент сборки — служебная строка шапки, не часть бланка. */
  company: string;
  builtAt: string;
}

const PAGE_W = 595.28;
const MARGIN = 34;
const CONTENT_W = PAGE_W - 2 * MARGIN;
const COL_GAP = 8;
const COL_W = (CONTENT_W - COL_GAP) / 2;
/** Отступ тела раздела — под кружок с номером. */
const SECTION_INDENT = 19;
const BODY = 8.5;

const C = {
  ink: "#0f172a",
  inkSoft: "#334155",
  muted: "#5b6478",
  rule: "#c8d0dc",
  frame: "#9fb0c8",
  head: "#eef2f8",
  accent: "#1d4ed8",
  white: "#ffffff",
};

/**
 * Межстрочный интервал — у каждого текстового стиля, а не у Page: унаследованный
 * от Page lineHeight ломает узлы с `render`, и «Seite n von N» пропадает целиком
 * (react-pdf 4.9, грабли из pdf.tsx).
 */
const LH = { lineHeight: 1.3 };

const s = StyleSheet.create({
  page: {
    fontFamily: REPORT_FONT_STACK,
    fontSize: BODY,
    color: C.ink,
    paddingTop: 30,
    paddingBottom: 46,
    paddingHorizontal: MARGIN,
  },
  title: { fontSize: 15, fontWeight: 700, letterSpacing: -0.2, lineHeight: 1.2 },
  subject: { ...LH, fontSize: 9, color: C.inkSoft, marginTop: 2 },
  meta: { ...LH, fontSize: 7, color: C.muted, marginTop: 1 },
  titleRule: { height: 2, backgroundColor: C.accent, borderRadius: 1, marginTop: 8, marginBottom: 4 },

  section: { marginTop: 8 },
  sectionHead: { flexDirection: "row", alignItems: "center", marginBottom: 3 },
  // Не фиксированная ширина: раздел «10 / 11» бланка — двузначный, и кружок
  // под один знак резал бы его пополам поверх заголовка.
  num: {
    minWidth: 14,
    height: 14,
    borderRadius: 7,
    borderWidth: 0.9,
    borderColor: C.accent,
    paddingHorizontal: 3,
    alignItems: "center",
    justifyContent: "center",
    marginRight: 5,
  },
  numText: { fontSize: 7, fontWeight: 700, color: C.accent },
  sectionTitle: { fontSize: 8.5, fontWeight: 700, letterSpacing: 0.2 },
  sectionBody: { paddingLeft: SECTION_INDENT },

  cols: { flexDirection: "row" },
  col: { width: COL_W, borderWidth: 0.7, borderColor: C.frame, borderRadius: 3 },
  colGap: { width: COL_GAP },
  colHead: {
    ...LH,
    fontSize: 7.5,
    fontWeight: 700,
    color: C.inkSoft,
    backgroundColor: C.head,
    paddingVertical: 2,
    paddingHorizontal: 5,
    borderBottomWidth: 0.7,
    borderBottomColor: C.frame,
  },
  colBody: { paddingVertical: 3, paddingHorizontal: 5 },

  fieldRow: { flexDirection: "row", paddingVertical: 1.5 },
  fieldLabel: { ...LH, width: "38%", fontSize: 7, color: C.muted, paddingRight: 4 },
  fieldValue: { ...LH, width: "62%", fontSize: BODY },

  line: { ...LH, fontSize: BODY },
  lineMuted: { ...LH, fontSize: BODY, color: C.muted },
  listItem: { ...LH, fontSize: BODY, marginTop: 1 },

  sketchRow: { flexDirection: "row", flexWrap: "wrap" },
  sketchBox: {
    // Два эскиза в ряд внутри отступа раздела: ширина считается с учётом обоих
    // правых полей, иначе второй уезжает на следующую строку.
    width: (CONTENT_W - SECTION_INDENT - 2 * COL_GAP) / 2,
    borderWidth: 0.7,
    borderColor: C.rule,
    borderRadius: 3,
    padding: 4,
    marginRight: COL_GAP,
    marginBottom: COL_GAP,
  },
  sketchLabel: { ...LH, fontSize: 7, color: C.muted, marginBottom: 2 },

  photoRow: { flexDirection: "row", flexWrap: "wrap", marginTop: 6 },
  photoBox: {
    // Два снимка в ряд по всей ширине страницы: приложение — не раздел бланка,
    // отступа под номер у него нет.
    width: (CONTENT_W - COL_GAP) / 2,
    borderWidth: 0.7,
    borderColor: C.rule,
    borderRadius: 3,
    padding: 4,
    marginBottom: COL_GAP,
  },
  photoImage: { width: "100%", height: 190, objectFit: "contain" },
  photoCaption: { ...LH, fontSize: 7, color: C.muted, marginTop: 3 },

  signBox: { paddingVertical: 4, paddingHorizontal: 5 },
  signImage: { width: COL_W - 20, height: 44, objectFit: "contain", objectPosition: "left" },
  signName: { ...LH, fontSize: 7.5, marginTop: 2 },
  signAt: { ...LH, fontSize: 7, color: C.muted },
  signMissing: { ...LH, fontSize: 8, color: C.inkSoft, paddingVertical: 12 },

  footer: {
    position: "absolute",
    left: MARGIN,
    right: MARGIN,
    bottom: 22,
    borderTopWidth: 0.7,
    borderTopColor: C.rule,
    paddingTop: 4,
    flexDirection: "row",
    justifyContent: "space-between",
    fontSize: 7,
    color: C.muted,
  },
});

function Field({ label, value }: { label: string; value: string }) {
  return (
    <View style={s.fieldRow}>
      <Text style={s.fieldLabel}>{label}</Text>
      <Text style={s.fieldValue}>{value || EMPTY}</Text>
    </View>
  );
}

function Section({ n, title, children }: { n: string; title: string; children: React.ReactNode }) {
  return (
    <View style={s.section} wrap={false}>
      <View style={s.sectionHead}>
        <View style={s.num}>
          <Text style={s.numText}>{n}</Text>
        </View>
        <Text style={s.sectionTitle}>{title}</Text>
      </View>
      <View style={s.sectionBody}>{children}</View>
    </View>
  );
}

/** Две колонки одинаковой ширины с рамками — форма бланка, не украшение. */
function TwoCols({
  data,
  render,
}: {
  data: UnfallberichtData;
  render: (side: UnfallberichtSide, which: "a" | "b") => React.ReactNode;
}) {
  return (
    <View style={s.cols}>
      <View style={s.col}>
        <Text style={s.colHead}>{data.a.title}</Text>
        <View style={s.colBody}>{render(data.a, "a")}</View>
      </View>
      <View style={s.colGap} />
      <View style={s.col}>
        <Text style={s.colHead}>{data.b.title}</Text>
        <View style={s.colBody}>{render(data.b, "b")}</View>
      </View>
    </View>
  );
}

/* eslint-disable jsx-a11y/alt-text -- Image здесь из @react-pdf: у PDF-картинки нет alt, правило для HTML <img>. */
function SignatureCell({ side, otherPartyMissing }: { side: UnfallberichtSide; otherPartyMissing: boolean }) {
  if (side.signature) {
    return (
      <View style={s.signBox}>
        <Image src={{ data: side.signature.png, format: "png" }} style={s.signImage} />
        <Text style={s.signName}>{side.signature.signerName || EMPTY}</Text>
        <Text style={s.signAt}>{side.signature.signedAt}</Text>
      </View>
    );
  }
  // Надпись стоит НА МЕСТЕ ПОДПИСИ, а не в примечаниях: страховая читает
  // бланк колонками, и «подписи нет» обязано быть видно там, где её ищут.
  return (
    <View style={s.signBox}>
      <Text style={s.signMissing}>{otherPartyMissing ? NO_OTHER_SIGNATURE : EMPTY}</Text>
    </View>
  );
}

function Sketches({ sketches }: { sketches: UnfallberichtSketch[] }) {
  if (!sketches.length) return <Text style={s.lineMuted}>{NOT_COLLECTED}</Text>;
  return (
    <View style={s.sketchRow}>
      {sketches.map((sk, i) => (
        <View key={`${sk.label}-${i}`} style={s.sketchBox} wrap={false}>
          <Text style={s.sketchLabel}>{sk.label}</Text>
          <Image src={{ data: sk.png, format: "png" }} style={{ width: "100%", height: 80, objectFit: "contain" }} />
        </View>
      ))}
    </View>
  );
}

function Photos({ photos, omitted }: { photos: UnfallberichtPhoto[]; omitted: number }) {
  return (
    <>
      <View style={s.photoRow}>
        {photos.map((p, i) => (
          <View
            key={`photo-${i}`}
            style={[s.photoBox, i % 2 === 0 ? { marginRight: COL_GAP } : {}]}
            wrap={false}
          >
            <Image src={{ data: p.jpeg, format: "jpg" }} style={s.photoImage} />
            <Text style={s.photoCaption}>{`${i + 1}. ${p.caption}`}</Text>
          </View>
        ))}
      </View>
      {omitted > 0 ? <Text style={s.lineMuted}>{photosOmittedText(omitted)}</Text> : null}
    </>
  );
}
/* eslint-enable jsx-a11y/alt-text */

function damageLines(side: UnfallberichtSide): React.ReactNode {
  if (!side.damagePoints.length) return <Text style={s.lineMuted}>{NOT_COLLECTED}</Text>;
  return side.damagePoints.map((p, i) => (
    <Text key={`${p}-${i}`} style={s.listItem}>
      {`• ${p}`}
    </Text>
  ));
}

export function UnfallberichtPdf({ data }: { data: UnfallberichtData }) {
  const police = data.policeCalled
    ? `Polizei: ja${data.policeCaseNumber ? ` · Aktenzeichen: ${data.policeCaseNumber}` : ""}`
    : "Polizei: nein";
  const footerLeft = `Europäischer Unfallbericht · ${data.plate} · ${data.occurredDate}`;
  return (
    <Document
      title={`Europäischer Unfallbericht · ${data.plate} · ${data.occurredDate}`}
      author={data.company}
      creator="KEPwise"
      producer="KEPwise"
      language="de"
    >
      <Page size="A4" style={s.page}>
        <View style={s.footer} fixed>
          <Text>{footerLeft}</Text>
          <Text render={({ pageNumber, totalPages }) => `Seite ${pageNumber} von ${totalPages}`} />
        </View>

        <Text style={s.title}>Europäischer Unfallbericht</Text>
        <Text style={s.subject}>{`${data.company} · ${data.plate}`}</Text>
        <Text style={s.meta}>{`Erstellt mit KEPwise am ${data.builtAt}`}</Text>
        <View style={s.titleRule} />

        <Section n="1" title="Datum des Unfalls">
          <Text style={s.line}>{`${data.occurredDate} · ${data.occurredTime} Uhr`}</Text>
        </Section>

        <Section n="2" title="Ort">
          <Text style={s.line}>{data.locationText || EMPTY}</Text>
          {data.coords ? <Text style={s.lineMuted}>{`GPS: ${data.coords}`}</Text> : null}
        </Section>

        <Section n="3" title="Verletzte, auch wenn leicht verletzt">
          <Text style={s.lineMuted}>{NOT_COLLECTED}</Text>
        </Section>

        <Section n="4" title="Sachschaden außer an Fahrzeug A und B">
          <Text style={s.lineMuted}>{NOT_COLLECTED}</Text>
        </Section>

        <Section n="5" title="Zeugen">
          {data.witnesses.length === 0 ? (
            <Text style={s.lineMuted}>{NOT_COLLECTED}</Text>
          ) : (
            data.witnesses.map((w, i) => (
              <Text key={`${w.name}-${i}`} style={s.listItem}>
                {`• ${[w.name, w.contact].filter(Boolean).join(" · ") || EMPTY}`}
              </Text>
            ))
          )}
        </Section>

        <Section n="6" title="Versicherungsnehmer / Halter">
          <TwoCols
            data={data}
            render={(side) => (
              <>
                <Field label="Name" value={side.holderName} />
                <Field label="Anschrift" value={side.holderAddress} />
              </>
            )}
          />
        </Section>

        <Section n="7" title="Fahrzeug">
          <TwoCols
            data={data}
            render={(side) => (
              <>
                <Field label="Marke / Typ" value={side.vehicleMakeModel} />
                <Field label="Amtl. Kennzeichen" value={side.vehiclePlate} />
              </>
            )}
          />
        </Section>

        <Section n="8" title="Versicherungsgesellschaft">
          <TwoCols
            data={data}
            render={(side) => (
              <>
                <Field label="Gesellschaft" value={side.insurer} />
                <Field label="Nr. der Police" value={side.policyNumber} />
                {side.deductible === null ? null : (
                  <Field label="Selbstbeteiligung" value={side.deductible} />
                )}
              </>
            )}
          />
        </Section>

        <Section n="9" title="Fahrer">
          <TwoCols data={data} render={(side) => <Field label="Name" value={side.driverName} />} />
        </Section>

        <Section n="10 / 11" title="Schadenstellen / sichtbare Schäden">
          <TwoCols data={data} render={(side) => <>{damageLines(side)}</>} />
        </Section>

        <Section n="12" title="Unfallumstände">
          <Text style={s.line}>{data.description || EMPTY}</Text>
          <Text style={s.lineMuted}>{`Verschulden: ${FAULT_TEXT[data.fault]}`}</Text>
        </Section>

        <Section n="13" title="Unfallskizze">
          <Sketches sketches={data.sketches} />
          {data.zoneMarks.length > 0 && (
            <Text style={s.lineMuted}>{`${ZONE_MARKS_LABEL} ${data.zoneMarks.join(", ")}`}</Text>
          )}
        </Section>

        <Section n="14" title="Bemerkungen">
          <Text style={s.line}>{police}</Text>
          {data.coords ? <Text style={s.lineMuted}>{`GPS: ${data.coords}`}</Text> : null}
          {data.note ? <Text style={s.line}>{data.note}</Text> : null}
        </Section>

        <Section n="15" title="Unterschriften">
          <View style={s.cols}>
            <View style={s.col}>
              <Text style={s.colHead}>{data.a.title}</Text>
              <SignatureCell side={data.a} otherPartyMissing={false} />
            </View>
            <View style={s.colGap} />
            <View style={s.col}>
              <Text style={s.colHead}>{data.b.title}</Text>
              <SignatureCell side={data.b} otherPartyMissing={!data.b.signature} />
            </View>
          </View>
        </Section>
      </Page>

      {/* Приложение со снимками — отдельной страницей после бланка: сам бланк
          остаётся узнаваемой формой из 15 разделов, а снимки идут к нему так
          же, как фото к бумажному бланку в конверте страховой (185). */}
      {photoAnnex(data) !== null ? (
        <Page size="A4" style={s.page}>
          <View style={s.footer} fixed>
            <Text>{footerLeft}</Text>
            <Text render={({ pageNumber, totalPages }) => `Seite ${pageNumber} von ${totalPages}`} />
          </View>
          <Text style={s.title}>{PHOTOS_TITLE}</Text>
          <Text style={s.subject}>{`${data.company} · ${data.plate} · ${data.occurredDate}`}</Text>
          <View style={s.titleRule} />
          {photoAnnex(data) === "photos" ? (
            <Photos photos={data.photos} omitted={data.photosOmitted} />
          ) : (
            <Text style={s.line}>{noPhotosText(data.noPhotosReason ?? "")}</Text>
          )}
        </Page>
      ) : null}
    </Document>
  );
}
