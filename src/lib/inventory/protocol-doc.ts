// Inventurprotokoll — модель документа для PDF (спек «Инвентарь» § 9, п. 1).
// Чистая функция: из данных пересчёта строит `ReportDocument`, ничего не читает
// и не пишет. Читает базу и рисует PDF маршрут
// `src/app/api/inventory/counts/[id]/protocol/route.ts`.
//
// Протокол — документ для налоговой, аудитора и Steuerberater, и он читается
// отдельно от программы. Поэтому он говорит сам о себе всё, что иначе знала бы
// только программа:
//   • «Vorläufig» — открытый пересчёт, без печати, на каждой странице (колонтитул);
//   • аннулированный — плашка с причиной на первой странице и первым разделом;
//   • заменённые отметки не исчезают, а зачёркнуты — со считающим, временем и
//     причиной (журнал только дописывается, и документ не должен выглядеть чище);
//   • печать пересчитывается при выгрузке: не совпала с записанной при закрытии —
//     слово «verändert» на первой странице, а не молчание;
//   • картинка подписи не скачалась — строка остаётся, документ говорит об этом.
//
// Слепой счёт (спек 6.3, п. 2): пока пересчёт открыт, «должно быть» вещей по
// количеству не печатается вообще — ни колонкой, ни разницей, ни итогом
// «Fehlt/Mehr». Маршрут отдаёт сюда полные данные (читает без `forCounter`), так
// что скрывает именно эта функция; тест держит это правило.
//
// Язык — как у ведомости инструктажа: параметр `locale` маршрута, иначе язык
// профиля. Немецкие термины (Inventur, Fehlbestand, Aufnahmeleiter…) — по
// docs/i18n-glossary.md.
import { formatDate, formatDateTime, intlLocale } from "@/lib/i18n/datetime";
import { t, tFormat, type Locale } from "@/lib/i18n/messages";
import type { ImageCell, ReportBlock, ReportDocument, ReportSection, TableBlock, TableCell } from "@/lib/reports/document";
import {
  DIFFERENCE_REASONS,
  type DifferenceReason,
  type InventoryCount,
  type InventoryCountEntry,
  type InventoryCountSignature,
} from "@/types/inventory";
import { counterSignaturesFresh, effectiveEntry, lineResult, type LineState } from "./count-logic";
import type { CountCounter, CountLineView, CountPlace } from "./count-query";
import { formatQty, qtyWithUnit } from "./labels";

export interface ProtocolData {
  /** Фирма (головная организация). */
  company: string;
  /**
   * Локация старого пересчёта (до 240 — на своей локации). У пересчёта фирмы
   * (`company_wide`) факт «Orte» строится из снимков мест строк, а это поле не печатается.
   */
  location: string;
  /** Часовой пояс организации: в нём печатаются все отметки времени. */
  timeZone: string | null;
  /** Момент выгрузки, ISO. */
  generatedAt: string;
  /** id этой выгрузки: печатается и пишется в хэш-журнал вместе с SHA-256 PDF. */
  exportId: string;
  count: InventoryCount;
  lines: CountLineView[];
  entries: InventoryCountEntry[];
  signatures: InventoryCountSignature[];
  places: CountPlace[];
  counters: CountCounter[];
  /** Id подписей, чей файл не скачался: документ говорит об этом вслух. */
  missingSignatureIds?: string[];
  /**
   * Вещи, заведённые этим пересчётом (событие `created` с его id). У открытого
   * пересчёта по ним строка обхода — «Bei Erstaufnahme erfasst», а вещь, бывшая
   * в реестре до него, — «gefunden» (как в базе и на экране проверки).
   * Без поля строки обхода считаются заведёнными.
   */
  createdItemIds?: ReadonlySet<string>;
}

export interface ProtocolSeal {
  /** Печать, записанная при закрытии (`sealed` в хэш-журнале). */
  stored: string | null;
  /** Печать по текущим данным; null — не удалось посчитать. */
  actual: string | null;
}

/**
 * Ключ картинки подписи в ImageMap. Префикс `sig:` с двоеточием обязателен:
 * рендерер различает вид картинки по части ключа до двоеточия.
 */
export function signatureImageKey(signatureId: string): string {
  return `sig:${signatureId}`;
}

/**
 * Слепой счёт касается и предварительного PDF: пока пересчёт открыт
 * (`counting` / `review`), «должно быть» вещей по количеству не печатается.
 * Закрытый и аннулированный печатают всё.
 */
export function protocolHidesExpected(count: Pick<InventoryCount, "blind_stock" | "status">): boolean {
  return count.blind_stock && (count.status === "counting" || count.status === "review");
}

/**
 * Слепой счёт на уровне данных: у вещей по количеству при открытом пересчёте
 * ключи `expected_qty` / `counted_qty` / `difference` и итог вырезаются ДО
 * построения документа — так значение не доедет в PDF, даже если построитель
 * однажды напечатает лишнее. Остальное возвращается как есть.
 */
export function redactBlindLines(
  count: Pick<InventoryCount, "blind_stock" | "status">,
  lines: CountLineView[],
): CountLineView[] {
  if (!protocolHidesExpected(count)) return lines;
  return lines.map((l) => {
    if (l.item_kind !== "stock") return l;
    // eslint-disable-next-line @typescript-eslint/no-unused-vars -- вырезаем ключи
    const { expected_qty, counted_qty, difference, ...rest } = l;
    return { ...rest, result: null };
  });
}

// ── ключи словаря ───────────────────────────────────────────────────────────

const METHOD_KEY = {
  stichtag: "invProtoMethodStichtag",
  verlegt: "invProtoMethodVerlegt",
  permanent: "invProtoMethodPermanent",
} as const;

const STATUS_KEY = {
  counting: "invProtoStatusCounting",
  review: "invProtoStatusReview",
  closed: "invProtoStatusClosed",
  annulled: "invProtoStatusAnnulled",
} as const;

const REASON_KEY: Record<DifferenceReason, string> = {
  consumption: "invProtoReasonConsumption",
  booking_error: "invProtoReasonBookingError",
  misplaced: "invProtoReasonMisplaced",
  lost: "invProtoReasonLost",
  stolen: "invProtoReasonStolen",
  defect: "invProtoReasonDefect",
  found_unbooked: "invProtoReasonFoundUnbooked",
  other: "invProtoReasonOther",
};

const RESULT_KEY: Record<LineState, string> = {
  open: "invProtoResOpen",
  ok: "invProtoResOk",
  missing: "invProtoResMissing",
  still_missing: "invProtoResStillMissing",
  surplus: "invProtoResSurplus",
  moved: "invProtoResMoved",
  found: "invProtoResFound",
  recorded: "invProtoResRecorded",
  conflict: "invProtoResConflict",
  withdrawn: "invProtoResWithdrawn",
};

// ── вспомогательные ─────────────────────────────────────────────────────────

/** Зачёркнутая клетка — текст читается, но не действует (заменённая отметка). */
function struck(text: string): ImageCell {
  return { image: null, text, struck: true };
}

const isDifferenceReason = (v: string): v is DifferenceReason => (DIFFERENCE_REASONS as readonly string[]).includes(v);

function qtyText(locale: Locale, line: CountLineView, qty: number): string {
  return line.item_kind === "stock" ? qtyWithUnit(qty, line.unit, locale, (k) => t(locale, k)) : formatQty(qty, locale);
}

function signed(n: number, locale: Locale): string {
  return `${n > 0 ? "+" : ""}${formatQty(n, locale)}`;
}

function byTime<T extends { created_at: string; id: string }>(a: T, b: T): number {
  return Date.parse(a.created_at) - Date.parse(b.created_at) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

const isLive = (l: CountLineView) => l.withdrawn_at === null && l.same_as_line_id === null;

// ── построение ──────────────────────────────────────────────────────────────

export function protocolDocument(data: ProtocolData, locale: Locale, seal: ProtocolSeal): ReportDocument {
  const { count, timeZone: tz } = data;
  const stamp = (v: string | null) => (v ? formatDateTime(v, tz, locale) : "—");
  const stampDate = (v: string | null) => (v ? formatDate(v, tz, locale) : "—");
  // Колонка `date` — календарная дата организации: пояс не применяем, иначе у
  // пояса западнее UTC полночь уехала бы на сутки назад.
  const plainDate = (v: string) => formatDate(v, "UTC", locale);

  const closed = count.status === "closed";
  const annulled = count.status === "annulled";
  const provisional = !closed && !annulled;
  const hide = protocolHidesExpected(count);

  // ── отметки: по строкам, с учётом «та же вещь» ─────────────────────────────
  const entriesByLine = new Map<string, InventoryCountEntry[]>();
  for (const e of [...data.entries].sort(byTime)) {
    const list = entriesByLine.get(e.line_id);
    if (list) list.push(e);
    else entriesByLine.set(e.line_id, [e]);
  }
  const linkedTo = new Map<string, CountLineView[]>();
  for (const l of data.lines) {
    if (l.same_as_line_id !== null && l.withdrawn_at === null) {
      const list = linkedTo.get(l.same_as_line_id);
      if (list) list.push(l);
      else linkedTo.set(l.same_as_line_id, [l]);
    }
  }
  /** Отметки живой строки: свои и строк, привязанных к ней как «та же вещь». */
  const foldedEntries = (line: CountLineView): InventoryCountEntry[] => {
    const own = entriesByLine.get(line.id) ?? [];
    const linked = (linkedTo.get(line.id) ?? []).flatMap((l) => entriesByLine.get(l.id) ?? []);
    return linked.length === 0 ? own : [...own, ...linked].sort(byTime);
  };

  /** Действующая отметка целиком (`effectiveEntry` отдаёт урезанный вид). */
  const effectiveOf = (entries: InventoryCountEntry[]): InventoryCountEntry | null => {
    const e = effectiveEntry(entries);
    return e ? (entries.find((x) => x.id === e.id) ?? null) : null;
  };

  const lineNoById = new Map(data.lines.map((l) => [l.id, l.line_no]));
  // Живая подпись места — только когда снимка нет. Старый пересчёт (до 240) печатал
  // голое имя комнаты: его повторная выдача не меняется, полная подпись — у пересчёта фирмы.
  const livePlaceName = (id: string | null): string | undefined => {
    const p = id ? data.places.find((x) => x.id === id) : undefined;
    if (!p) return undefined;
    return !count.company_wide && p.rawName ? p.rawName : p.name;
  };
  const placeName = (l: CountLineView) => l.place_name ?? livePlaceName(l.place_id) ?? "—";

  /** Итог живой строки: у закрытого — записанный базой, иначе по отметкам. */
  const resultOf = (line: CountLineView): LineState => {
    const entries = foldedEntries(line);
    if (closed && line.result) return line.result;
    const itemExisted =
      line.source === "added" && line.item_id !== null && data.createdItemIds
        ? !data.createdItemIds.has(line.item_id)
        : undefined;
    return lineResult({ ...line, expected_qty: line.expected_qty ?? null, item_existed: itemExisted }, entries);
  };

  /** Причина: код из справочника — словами, свободный текст — как есть. */
  const reasonText = (v: string | null): string => {
    if (!v) return "";
    return isDifferenceReason(v) ? t(locale, REASON_KEY[v]) : v;
  };
  /** Причина разницы с умолчаниями базы (минус по количеству — расход, плюс — найдено). */
  const lineReason = (line: CountLineView, res: LineState): string => {
    if (line.difference_reason) return reasonText(line.difference_reason);
    if (line.item_kind === "stock" && res === "missing") return t(locale, REASON_KEY.consumption);
    if (line.item_kind === "stock" && res === "surplus") return t(locale, REASON_KEY.found_unbooked);
    return "";
  };
  const entryReason = (e: InventoryCountEntry) => reasonText(e.correction_reason ?? e.note);

  // ── живые строки и итоги ───────────────────────────────────────────────────
  const live = data.lines.filter(isLive).sort((a, b) => a.line_no - b.line_no);
  const states = new Map(live.map((l) => [l.id, resultOf(l)]));
  const counted = live.filter((l) => foldedEntries(l).length > 0).length;
  const withResult = (res: LineState) => live.filter((l) => states.get(l.id) === res);

  // ── таблица по местам ──────────────────────────────────────────────────────
  const columns = hide
    ? [t(locale, "invProtoColNo"), t(locale, "invProtoColInvNo"), t(locale, "invProtoColItem"), t(locale, "invProtoColCounted"), t(locale, "invProtoColResult")]
    : [
        t(locale, "invProtoColNo"),
        t(locale, "invProtoColInvNo"),
        t(locale, "invProtoColItem"),
        t(locale, "invProtoColExpected"),
        t(locale, "invProtoColCounted"),
        t(locale, "invProtoColDiff"),
        t(locale, "invProtoColResult"),
      ];
  const colWidths = hide ? ["6%", "16%", "30%", "10%", "38%"] : ["5%", "14%", "25%", "9%", "9%", "8%", "30%"];
  const numeric = hide ? [false, false, false, true, false] : [false, false, false, true, true, true, false];

  /** Строка таблицы из значений по колонкам; в скрытом виде Soll и Diff уходят. */
  const row = (c: {
    no: TableCell;
    inv: TableCell;
    item: TableCell;
    expected: TableCell;
    counted: TableCell;
    diff: TableCell;
    result: TableCell;
  }): TableCell[] =>
    hide ? [c.no, c.inv, c.item, c.counted, c.result] : [c.no, c.inv, c.item, c.expected, c.counted, c.diff, c.result];

  const itemText = (line: CountLineView): string => {
    const parts = [line.item_name];
    if (line.serial_number) parts[0] = `${line.item_name} · ${line.serial_number}`;
    if (line.place_detail) parts.push(line.place_detail);
    if (line.source === "added") parts.push(`+ ${t(locale, "invProtoAddedMark")}`);
    return parts.join("\n");
  };

  const expectedText = (line: CountLineView): string => {
    if (line.source === "added") return "—";
    if (line.expected_status === "missing") return t(locale, "invStatusMissing");
    if (line.expected_qty === null || line.expected_qty === undefined) return "—";
    return qtyText(locale, line, line.expected_qty);
  };

  const entryStruck = (e: InventoryCountEntry, line: CountLineView, reason: string): TableCell[] =>
    row({
      no: struck(""),
      inv: struck(""),
      item: struck(
        tFormat(locale, "invProtoEntryBy", { name: e.counter_name, time: stamp(e.created_at) }) +
          (e.is_recount ? ` · ${t(locale, "invProtoRecount")}` : ""),
      ),
      expected: struck(""),
      counted: struck(qtyText(locale, line, e.counted_qty)),
      diff: struck(""),
      result: struck(reason),
    });

  /** Строки живой позиции: она сама и под ней — заменённые отметки зачёркнутыми. */
  const liveRows = (line: CountLineView): TableCell[][] => {
    const entries = foldedEntries(line);
    const eff = effectiveOf(entries);
    const res = states.get(line.id) ?? "open";
    const hideStock = hide && line.item_kind === "stock";
    const reason = hideStock ? "" : lineReason(line, res);

    const resultLines: string[] = [];
    if (!(hideStock && res !== "open")) {
      resultLines.push(reason && res !== "ok" ? `${t(locale, RESULT_KEY[res])} · ${reason}` : t(locale, RESULT_KEY[res]));
    }
    if (line.resolution_note) resultLines.push(line.resolution_note);
    if (eff) {
      const own = entryReason(eff);
      if (own && own !== reason && own !== line.resolution_note) resultLines.push(own);
      if (eff.found_place_name && eff.found_place_id !== line.place_id) {
        resultLines.push(tFormat(locale, "invProtoFoundIn", { place: eff.found_place_name }));
      }
      resultLines.push(
        tFormat(locale, "invProtoCountedBy", { name: eff.counter_name, time: stamp(eff.created_at) }) +
          (eff.is_recount ? ` · ${t(locale, "invProtoRecount")}` : ""),
      );
    }

    const showDiff = line.item_kind === "stock" && eff && typeof line.expected_qty === "number";
    const out: TableCell[][] = [
      row({
        no: String(line.line_no),
        inv: line.inventory_number,
        item: itemText(line),
        expected: expectedText(line),
        counted: eff ? qtyText(locale, line, eff.counted_qty) : "—",
        diff: showDiff ? signed(eff!.counted_qty - (line.expected_qty as number), locale) : "—",
        result: resultLines.join("\n"),
      }),
    ];

    // Заменённые отметки — под строкой, зачёркнутые. Причина — та, что назвал
    // заменивший: «почему поправили» — вопрос проверяющего; своя заметка — если её нет.
    for (let i = 0; i < entries.length; i++) {
      const e = entries[i];
      if (eff && e.id === eff.id) continue;
      const replacedBy = entries.slice(i + 1).find((x) => x.id !== e.id);
      const why = (replacedBy && entryReason(replacedBy)) || entryReason(e);
      out.push(entryStruck(e, line, why));
    }
    return out;
  };

  /** Строка, снятая («добавлено по ошибке») или привязанная к другой («та же вещь»). */
  const voidRows = (line: CountLineView): TableCell[][] => {
    const why =
      line.same_as_line_id !== null
        ? tFormat(locale, "invProtoSameAs", { no: lineNoById.get(line.same_as_line_id) ?? "?" })
        : tFormat(locale, "invProtoWithdrawn", { reason: line.withdrawn_reason ?? "—" });
    const out: TableCell[][] = [
      row({
        no: struck(String(line.line_no)),
        inv: struck(line.inventory_number),
        item: struck(itemText(line)),
        expected: struck(""),
        counted: struck(""),
        diff: struck(""),
        result: struck(why),
      }),
    ];
    // Отметки привязанной к другой строки печатаются под целевой; снятой — здесь.
    if (line.same_as_line_id === null) {
      for (const e of entriesByLine.get(line.id) ?? []) out.push(entryStruck(e, line, ""));
    }
    return out;
  };

  const groups = new Map<string, { title: string; lines: CountLineView[] }>();
  for (const line of [...data.lines].sort((a, b) => a.line_no - b.line_no)) {
    const key = line.place_id ?? `name:${line.place_name ?? ""}`;
    const g = groups.get(key);
    if (g) g.lines.push(line);
    else groups.set(key, { title: placeName(line), lines: [line] });
  }
  const collator = new Intl.Collator(intlLocale(locale), { sensitivity: "base", numeric: true });
  const placeTables: TableBlock[] = [...groups.values()]
    .sort((a, b) => collator.compare(a.title, b.title))
    .map((g) => ({
      kind: "table" as const,
      title: g.title,
      columns,
      colWidths,
      numeric,
      rows: g.lines.flatMap((l) => (isLive(l) ? liveRows(l) : voidRows(l))),
    }));

  // ── разделы ────────────────────────────────────────────────────────────────
  const sections: ReportSection[] = [];
  const section = (id: string, title: string, blocks: ReportBlock[], personal = false): ReportSection => {
    const s = { id, title, internal: false, personal, blocks };
    sections.push(s);
    return s;
  };

  const annulledText = tFormat(locale, "invProtoAnnulledText", {
    date: stampDate(count.annulled_at),
    reason: count.annul_reason ?? "—",
  });

  // Аннулирование и «Vorläufig» — первым разделом: документ не должен
  // выглядеть действующим ни на первой странице, ни при беглом просмотре.
  if (annulled) {
    section("status", t(locale, "invProtoStatusAnnulled"), [{ kind: "note", text: annulledText }]);
  } else if (provisional) {
    const blocks: ReportBlock[] = [{ kind: "note", text: t(locale, "invProtoProvisionalNote") }];
    if (hide) blocks.push({ kind: "note", text: t(locale, "invProtoProvisionalBlind") });
    section("status", t(locale, "invProtoProvisional"), blocks);
  }

  const lineBlocks: ReportBlock[] = placeTables.length
    ? [...placeTables, { kind: "note", text: t(locale, "invProtoLegend") }]
    : [{ kind: "empty", reason: "not_recorded", text: t(locale, "invProtoNone") }];
  section("lines", t(locale, "invProtoSecLines"), lineBlocks);

  // Итоговые блоки — только у закрытого: пока идёт счёт, итогов ещё нет, а
  // у аннулированного они не применялись к реестру.
  if (closed) {
    const none = (): ReportBlock => ({ kind: "empty", reason: "none_in_period", text: t(locale, "invProtoNone") });
    const placeCol = t(locale, "invPlace");

    const shortage = withResult("missing");
    section("shortage", t(locale, "invProtoSecShortage"), [
      shortage.length
        ? {
            kind: "table",
            columns: [
              t(locale, "invProtoColNo"),
              t(locale, "invProtoColInvNo"),
              t(locale, "invProtoColItem"),
              placeCol,
              t(locale, "invProtoColExpected"),
              t(locale, "invProtoColCounted"),
              t(locale, "invProtoColShort"),
              t(locale, "invProtoColReason"),
            ],
            colWidths: ["5%", "13%", "21%", "13%", "9%", "9%", "9%", "21%"],
            numeric: [false, false, false, false, true, true, true, false],
            rows: shortage.map((l) => {
              const eff = effectiveOf(foldedEntries(l));
              const got = eff?.counted_qty ?? 0;
              const exp = typeof l.expected_qty === "number" ? l.expected_qty : 1;
              return [
                String(l.line_no),
                l.inventory_number,
                l.item_name,
                placeName(l),
                qtyText(locale, l, exp),
                qtyText(locale, l, got),
                qtyText(locale, l, Math.max(exp - got, 0)),
                lineReason(l, "missing") || "—",
              ];
            }),
          }
        : none(),
      { kind: "note", text: t(locale, "invProtoShortageNote") },
    ]);

    const still = withResult("still_missing");
    section("still-missing", t(locale, "invProtoSecStillMissing"), [
      still.length
        ? {
            kind: "table",
            columns: [t(locale, "invProtoColNo"), t(locale, "invProtoColInvNo"), t(locale, "invProtoColItem"), placeCol],
            colWidths: ["6%", "18%", "46%", "30%"],
            rows: still.map((l) => [String(l.line_no), l.inventory_number, l.item_name, placeName(l)]),
          }
        : none(),
      { kind: "note", text: t(locale, "invProtoStillMissingNote") },
    ]);

    const recorded = withResult("recorded");
    section("recorded", t(locale, "invProtoSecRecorded"), [
      recorded.length
        ? {
            kind: "table",
            columns: [t(locale, "invProtoColNo"), t(locale, "invProtoColInvNo"), t(locale, "invProtoColItem"), placeCol, t(locale, "invProtoColQty")],
            colWidths: ["6%", "16%", "36%", "26%", "16%"],
            numeric: [false, false, false, false, true],
            rows: recorded.map((l) => [
              String(l.line_no),
              l.inventory_number,
              l.item_name,
              placeName(l),
              qtyText(locale, l, effectiveOf(foldedEntries(l))?.counted_qty ?? 0),
            ]),
          }
        : none(),
      { kind: "note", text: t(locale, "invProtoRecordedNote") },
    ]);
  }

  // ── подписи ────────────────────────────────────────────────────────────────
  const roleLabel = (r: "counter" | "leader") => t(locale, r === "leader" ? "invProtoRoleLeader" : "invProtoRoleCounter");
  const sigs = [...data.signatures].sort(byTime);
  const sigRows: TableCell[][] = [];
  for (const s of sigs.filter((x) => x.status !== "voided").sort((a, b) => Number(a.role === "leader") - Number(b.role === "leader"))) {
    if (s.status === "unable") {
      sigRows.push([
        roleLabel(s.role),
        s.signer_name,
        stamp(s.created_at),
        { image: null, text: tFormat(locale, "invProtoSigUnable", { reason: s.unable_reason ?? "—" }) },
      ]);
    } else {
      sigRows.push([
        roleLabel(s.role),
        s.signer_name,
        stamp(s.signed_at ?? s.created_at),
        s.signature_path
          ? { image: { key: signatureImageKey(s.id) }, text: "" }
          : { image: null, text: t(locale, "invProtoSigMissingFile") },
      ]);
    }
  }
  // Считавшие без свежей подписи — строкой: пустое место читается как «забыли».
  const counterName = new Map(data.counters.map((c) => [c.userId ?? `name:${c.name}`, c.name]));
  const live2 = sigs.filter((s) => s.status !== "voided");
  for (const c of counterSignaturesFresh(data.entries, live2)) {
    if (c.state !== "missing" && c.state !== "stale") continue;
    sigRows.push([
      roleLabel("counter"),
      counterName.get(c.userId) ?? c.userId.replace(/^name:/, ""),
      "—",
      { image: null, text: t(locale, c.state === "stale" ? "invProtoSigStale" : "invProtoSigNotSigned") },
    ]);
  }
  if (!live2.some((s) => s.role === "leader" && s.status === "signed")) {
    sigRows.push([
      roleLabel("leader"),
      count.leader_name ?? "—",
      "—",
      { image: null, text: t(locale, "invProtoSigNotSigned") },
    ]);
  }

  const sigBlocks: ReportBlock[] = [
    {
      kind: "table",
      columns: [
        t(locale, "invProtoColRole"),
        t(locale, "invProtoColName"),
        t(locale, "invProtoColTime"),
        t(locale, "invProtoColSignature"),
      ],
      // Ширины заданы руками: у клетки с картинкой длины текста нет.
      colWidths: ["18%", "28%", "20%", "34%"],
      rowHeight: 34,
      rows: sigRows,
    },
  ];
  const missingFiles = data.missingSignatureIds?.length ?? 0;
  if (missingFiles > 0) sigBlocks.push({ kind: "note", text: tFormat(locale, "invProtoSigFilesMissing", { n: missingFiles }) });
  section("signatures", t(locale, "invProtoSecSignatures"), sigBlocks, true);

  const voided = sigs.filter((s) => s.status === "voided");
  if (voided.length > 0) {
    section(
      "corrections",
      t(locale, "invProtoSecCorrections"),
      [
        {
          kind: "table",
          columns: [
            t(locale, "invProtoColName"),
            t(locale, "invProtoColRole"),
            t(locale, "invProtoColTime"),
            t(locale, "invProtoColReason"),
          ],
          colWidths: ["26%", "18%", "20%", "36%"],
          rows: voided.map((s) => [
            s.signer_name,
            roleLabel(s.role),
            stamp(s.signed_at ?? s.created_at),
            tFormat(locale, "invProtoSigVoided", {
              date: stamp(s.voided_at),
              // 'superseded' — служебный код базы (новая подпись того же человека
              // погасила прежнюю): в протоколе — словами, не английским кодом.
              reason: s.void_reason === "superseded" ? t(locale, "invProtoSigSuperseded") : (s.void_reason ?? "—"),
            }),
          ]),
        },
      ],
      true,
    );
  }

  // ── печать ─────────────────────────────────────────────────────────────────
  const altered = closed && seal.stored !== null && seal.actual !== null && seal.stored !== seal.actual;
  const sealRows = [{ label: t(locale, "invProtoDocId"), value: data.exportId }];
  let sealNote: string;
  if (closed) {
    sealRows.push(
      { label: t(locale, "invProtoHashNow"), value: seal.actual ?? "—" },
      { label: t(locale, "invProtoHashAtClose"), value: seal.stored ?? "—" },
    );
    sealNote =
      seal.stored === null
        ? t(locale, "invProtoSealMissing")
        : seal.actual === null
          ? t(locale, "invProtoSealUnknown")
          : altered
            ? tFormat(locale, "invProtoSealMismatch", { hash: seal.stored })
            : t(locale, "invProtoSealOk");
  } else {
    sealNote = t(locale, annulled ? "invProtoSealAnnulled" : "invProtoSealNone");
  }
  section("seal", t(locale, "invProtoSecSeal"), [
    { kind: "kv", rows: sealRows },
    { kind: "note", text: sealNote },
  ]);

  // ── первая страница ────────────────────────────────────────────────────────
  const counterNames = data.counters.map((c) => c.name).join(", ") || "—";
  // Подписи мест — из снимков строк (`place_name`): повторная выдача закрытого протокола
  // после переименования локации или комнаты выглядит так же. Живая подпись — только для
  // места рамки без единой строки (пустая комната).
  const snapshotName = new Map<string, string>();
  for (const l of data.lines) if (l.place_id && l.place_name && !snapshotName.has(l.place_id)) snapshotName.set(l.place_id, l.place_name);
  // Id без снимка и без живого места — место удалено вместе со своей локацией (R19):
  // протокол выдаётся только при full view, живые места рамки он видит все, значит это
  // место без строк — ничего не посчитано, печатать нечего (а не «—»).
  const scopeNames = (count.place_ids ?? []).flatMap((id) => {
    const name = snapshotName.get(id) ?? livePlaceName(id);
    return name ? [name] : [];
  });
  // Рамка пересчёта фирмы — развёрнутый список (место-локация и её комнаты) в порядке
  // базы: по алфавиту читается деревом («Depot Süd», «Depot Süd · Halle», …).
  const scope = count.place_ids
    ? (count.company_wide ? [...new Set(scopeNames)].sort((a, b) => a.localeCompare(b, "de")) : scopeNames).join(", ") ||
      "—"
    : t(locale, "invProtoScopeAll");
  // «Orte» у пересчёта фирмы — места строк из снимков, по порядку строк; «Standort» у
  // старого — его локация.
  const location = count.company_wide
    ? [...new Set([...data.lines].sort((a, b) => a.line_no - b.line_no).map((l) => l.place_name).filter((n): n is string => Boolean(n)))].join(", ")
    : data.location;
  const period = count.closed_at
    ? `${stampDate(count.started_at)} – ${stampDate(count.closed_at)}`
    : tFormat(locale, "invProtoPeriodOpen", { from: stampDate(count.started_at) });

  const tiles: ReportDocument["summary"]["tiles"] = [];
  if (annulled) {
    tiles.push({
      label: t(locale, "invProtoStatusAnnulled"),
      value: stampDate(count.annulled_at),
      note: count.annul_reason ?? "—",
      tone: "alert",
    });
  } else if (provisional) {
    tiles.push({
      label: t(locale, "invProtoProvisional"),
      value: "!",
      note: t(locale, "invProtoProvisionalShort"),
      tone: "alert",
    });
  }
  if (altered) {
    tiles.push({
      label: t(locale, "invProtoHashNow"),
      value: t(locale, "invProtoHashAltered"),
      // Плашка узкая: хэш целиком в разделе «Prüfsumme», здесь только начало.
      note: tFormat(locale, "invProtoSealMismatch", { hash: `${(seal.stored ?? "—").slice(0, 16)}…` }),
      tone: "alert",
    });
  }
  tiles.push({ label: t(locale, "invProtoTileLines"), value: String(live.length) });
  if (closed) {
    tiles.push(
      { label: t(locale, "invProtoSecShortage"), value: String(withResult("missing").length) },
      { label: t(locale, "invProtoSecStillMissing"), value: String(withResult("still_missing").length) },
      { label: t(locale, "invProtoSecRecorded"), value: String(withResult("recorded").length) },
    );
  } else {
    tiles.push({ label: t(locale, "invProtoTileCounted"), value: `${counted}/${live.length}` });
  }

  const number = tFormat(locale, "invProtoNo", { no: count.count_no });
  const stateLabel = t(locale, STATUS_KEY[count.status]);

  return {
    locale,
    title: t(locale, "invProtoTitle"),
    subject: `${count.title} · ${t(locale, METHOD_KEY[count.method])}`,
    // «Vorläufig» — в колонтитуле каждой страницы (footerNote) и в первом разделе.
    subjectShort: number,
    period: `${t(locale, "invProtoFactRefDate")}: ${plainDate(count.reference_date)}`,
    generatedAt: stamp(data.generatedAt),
    company: data.company,
    summary: {
      tiles,
      facts: [
        { label: t(locale, "briefingNachweisCompany"), value: data.company || "—" },
        // У пересчёта фирмы это места строк, а не локация: подпись «Orte», не «Standort».
        { label: t(locale, count.company_wide ? "invProtoFactPlaces" : "invProtoFactLocation"), value: location || "—" },
        { label: t(locale, "invProtoFactCount"), value: `${number} · ${count.title}` },
        { label: t(locale, "invProtoFactMethod"), value: t(locale, METHOD_KEY[count.method]) },
        { label: t(locale, "invProtoFactRefDate"), value: plainDate(count.reference_date) },
        { label: t(locale, "invProtoFactPeriod"), value: period },
        { label: t(locale, "invProtoRoleLeader"), value: count.leader_name ?? "—" },
        { label: t(locale, "invProtoRoleCounter"), value: counterNames },
        { label: t(locale, "invProtoFactScope"), value: scope },
        {
          label: t(locale, "invProtoFactMode"),
          value: t(locale, count.blind_stock ? "invProtoModeBlind" : "invProtoModeOpen"),
        },
        ...(count.instruction.trim()
          ? [{ label: t(locale, "invProtoFactInstruction"), value: count.instruction.trim() }]
          : []),
        { label: t(locale, "invProtoFactState"), value: stateLabel },
      ],
      factsAsOf: tFormat(locale, "invProtoAsOf", { date: stampDate(data.generatedAt) }),
    },
    summaryTitle: t(locale, "invProtoSummaryTitle"),
    factsTitle: t(locale, "invProtoFactsTitle"),
    contentsTitle: t(locale, "rptContents"),
    internalMark: "",
    internalShort: "",
    timelineColumns: [t(locale, "invProtoColTime"), t(locale, "invProtoColResult"), t(locale, "invProtoColItem")],
    photoUnavailable: t(locale, "invProtoSigMissingFile"),
    pageLabel: t(locale, "invProtoPageOf"),
    // Колонтитул каждой страницы: у открытого пересчёта «Vorläufig» стоит на всех листах.
    footerNote: `KEPwise · ${t(locale, "invProtoTitle")} ${number}${provisional ? ` · ${t(locale, "invProtoProvisional")}` : ""}`,
    sections,
  };
}
