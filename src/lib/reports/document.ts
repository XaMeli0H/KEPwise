// Нейтральная структура отчёта: одна на PDF и Excel, поэтому содержание всегда
// совпадает. Рендереры про машину ничего не знают.

export type EmptyReason = "not_recorded" | "none_in_period" | "not_applicable";

export type KeyValue = { label: string; value: string };
/** tone "alert" — пометка-предупреждение красным («1 selbst verschuldet»). */
export type Tile = { label: string; value: string; note?: string; tone?: "alert" };
export type ImageRef = { key: string; caption?: string };

export type KeyValueBlock = { kind: "kv"; rows: KeyValue[] };
/** Формат числа: Excel пишет число с numFmt, PDF печатает text. */
export type NumFormat = "km" | "money" | "decimal" | "percent" | "integer";
/**
 * Числовая ячейка: n — сырое число (null — не внесено: в Excel пустая ячейка), text — ровно
 * то, что печатает PDF в языке документа. Число и текст строит построитель одним правилом.
 */
export type NumCell = { n: number | null; text: string; fmt: NumFormat };
export type TableCell = string | number | null | NumCell;

/** Текст ячейки для печати и сравнения: у числовой — её text. */
export function cellText(v: TableCell): string | number | null {
  return v !== null && typeof v === "object" ? v.text : v;
}

export type TableBlock = {
  kind: "table";
  /** Подпись над таблицей, когда в разделе их несколько. */
  title?: string;
  columns: string[];
  rows: TableCell[][];
  numeric?: boolean[];
};

export type TimelineTone = "default" | "alert" | "repair";
export type TimelineItem = {
  date: string;
  kindLabel: string;
  tone: TimelineTone;
  text: string;
  images?: ImageRef[];
  signature?: ImageRef;
  hash?: string;
};
export type TimelineBlock = { kind: "timeline"; items: TimelineItem[] };

export type ImageBlock = { kind: "images"; title?: string; images: ImageRef[] };

export type EmptyBlock = { kind: "empty"; reason: EmptyReason; text: string };

/** Пояснение к разделу: почему цифры такие («состояние на сегодня», «литры без пробега»). */
export type NoteBlock = { kind: "note"; text: string };

export type ReportBlock = KeyValueBlock | TableBlock | TimelineBlock | ImageBlock | EmptyBlock | NoteBlock;

export type ReportSection = {
  id: string;
  title: string;
  internal: boolean;
  personal: boolean;
  blocks: ReportBlock[];
};

export type ReportDocument = {
  locale: import("@/lib/i18n/messages").Locale;
  title: string;
  subject: string;
  /** Короткая строка машины для шапки страниц: госномер · номер в парке. */
  subjectShort: string;
  period: string;
  generatedAt: string;
  company: string;
  summary: { tiles: Tile[]; facts: KeyValue[]; factsAsOf: string };
  /** Подпись сводки: метка на первой странице PDF и имя первого листа Excel. */
  summaryTitle: string;
  /** Подпись блока фактов на первой странице («Fahrzeug»). */
  factsTitle: string;
  contentsTitle: string;
  internalMark: string;
  /** Короткая пометка внутреннего раздела в имени листа Excel: «Reparaturen (intern)». */
  internalShort: string;
  /** Шапка хронологии в Excel: дата / тип / описание. */
  timelineColumns: [string, string, string];
  /** Текст серой плашки вместо картинки, которая не загрузилась. */
  photoUnavailable: string;
  pageLabel: string; // "Seite {n} von {total}"
  sections: ReportSection[];
};

export type ImageMap = Record<string, { mime: "image/png" | "image/jpeg"; data: Buffer }>;
