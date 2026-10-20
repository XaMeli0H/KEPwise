// Нейтральная структура отчёта: одна на PDF и Excel, поэтому содержание всегда
// совпадает. Рендереры про машину ничего не знают.

export type EmptyReason = "not_recorded" | "none_in_period" | "not_applicable";

/**
 * `wide` — только у фактов первой страницы: значение длинное (список тем,
 * перечень должностей, имя файла) и занимает строку целиком. В паре с коротким
 * соседом оно растягивало строку сетки на десять линий, и лист читался хаосом.
 */
export type KeyValue = { label: string; value: string; wide?: boolean };

/**
 * Строки сетки фактов: короткие — по два в строке, `wide` — отдельной строкой.
 * Короткий без пары (перед широким или в конце) остаётся в строке один.
 */
export function factRows(facts: KeyValue[]): KeyValue[][] {
  const rows: KeyValue[][] = [];
  let open: KeyValue[] | null = null;
  for (const f of facts) {
    if (f.wide) {
      rows.push([f]);
      open = null;
    } else if (open) {
      open.push(f);
      open = null;
    } else {
      open = [f];
      rows.push(open);
    }
  }
  return rows;
}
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
/**
 * Клетка с картинкой: подпись в ведомости инструктажа рисуется В САМОЙ клетке —
 * так устроен бумажный бланк фирмы (Teilnehmerliste / Unterschriftennachweis),
 * и проверяющий читает строку целиком: номер, имя, дата, подпись.
 *
 * `image` = null — подписи нет, и тогда `text` обязан сказать почему
 * («Отсутствовал · отпуск»): пустая клетка читается как «забыли приложить», а
 * это ровно та двусмысленность, из-за которой документ теряет силу.
 */
export type ImageCell = {
  image: ImageRef | null;
  text: string;
  /**
   * Только у клетки без картинки: текст зачёркнут — заменённая отметка протокола
   * пересчёта. Она остаётся читаемой (журнал только дописывается), но не
   * действует. Пустой `text` у такой клетки печатается пустым, а не «—».
   */
  struck?: boolean;
  /**
   * Только у клетки с картинкой: высокой узкой картинке дать больше высоты
   * (фото росчерка с бумаги, 13.10). Явный признак, а не догадка по пропорции:
   * полноэкранный холст подписи пальцем на планшете тоже «высокий», и строки
   * таких подписей выросли бы вдвое в каждой ведомости и протоколе пересчёта
   * (/qa 13.10).
   */
  tall?: boolean;
};
export type TableCell = string | number | null | NumCell | ImageCell;

/** Клетка с картинкой, а не числовая: у обеих есть `text`, различает `image`. */
export function isImageCell(v: TableCell): v is ImageCell {
  return v !== null && typeof v === "object" && "image" in v;
}

/** Текст ячейки для печати и сравнения: у числовой и картиночной — её text. */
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
  /**
   * Доли колонок в процентах, когда содержимое их не задаёт: у клетки с
   * подписью длины текста нет, и автоширина отдала бы ей самую узкую колонку.
   */
  colWidths?: string[];
  /** Минимальная высота строки: клетка с подписью должна вмещать картинку. */
  rowHeight?: number;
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

/**
 * Строка для подписи от руки. Подпись инструктирующего система не собирает —
 * он подписывает распечатку, как подписывал бумажный бланк. Поэтому в документе
 * это линия с его напечатанным именем, а не пустое место: проверяющий видит,
 * чья подпись должна тут стоять.
 */
export type SignLineBlock = { kind: "signline"; label: string; name: string };

export type ReportBlock =
  | KeyValueBlock
  | TableBlock
  | TimelineBlock
  | ImageBlock
  | EmptyBlock
  | NoteBlock
  | SignLineBlock;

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
  /**
   * Подпись оглавления на первой странице («Inhalt»). Пустая строка — оглавления
   * нет: у коротких документов с одним-двумя разделами строка «Teilnehmer …… 2»
   * читалась как «два участника», а не «раздел на странице 2» (владелец, 20.10).
   */
  contentsTitle: string;
  internalMark: string;
  /** Короткая пометка внутреннего раздела в имени листа Excel: «Reparaturen (intern)». */
  internalShort: string;
  /** Шапка хронологии в Excel: дата / тип / описание. */
  timelineColumns: [string, string, string];
  /** Текст серой плашки вместо картинки, которая не загрузилась. */
  photoUnavailable: string;
  pageLabel: string; // "Seite {n} von {total}"
  /**
   * Своя строка футера вместо «KEPwise · <название>» — у выгрузок Marktzugang
   * там оговорка «KEPwise reicht nichts in Ihrem Namen ein» (ТЗ § 8).
   */
  footerNote?: string;
  sections: ReportSection[];
};

export type ImageMap = Record<string, { mime: "image/png" | "image/jpeg"; data: Buffer }>;
