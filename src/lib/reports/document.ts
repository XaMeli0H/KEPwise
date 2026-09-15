// Нейтральная структура отчёта: одна на PDF и Excel, поэтому содержание всегда
// совпадает. Рендереры про машину ничего не знают.

export type EmptyReason = "not_recorded" | "none_in_period" | "not_applicable";

export type KeyValue = { label: string; value: string };
export type Tile = { label: string; value: string; note?: string };
export type ImageRef = { key: string; caption?: string };

export type KeyValueBlock = { kind: "kv"; rows: KeyValue[] };
export type TableBlock = {
  kind: "table";
  /** Подпись над таблицей, когда в разделе их несколько. */
  title?: string;
  columns: string[];
  rows: (string | number | null)[][];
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
  period: string;
  generatedAt: string;
  company: string;
  summary: { tiles: Tile[]; facts: KeyValue[]; factsAsOf: string };
  contentsTitle: string;
  internalMark: string;
  pageLabel: string; // "Seite {n} von {total}"
  sections: ReportSection[];
};

export type ImageMap = Record<string, { mime: "image/png" | "image/jpeg"; data: Buffer }>;
