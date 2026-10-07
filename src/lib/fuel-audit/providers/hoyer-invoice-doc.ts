// src/lib/fuel-audit/providers/hoyer-invoice-doc.ts — строки текста → документ.
//
// Чистая функция: на входе координаты из текстового слоя, на выходе структура
// счёта. Никакого PDF здесь больше нет, поэтому всё покрывается тестами без
// файлов — кроме опоры, которая читается один раз в тесте.
//
// Колонки КАЛИБРУЮТСЯ ПО ШАПКЕ, а не зашиты: числа в счёте выровнены по
// правому краю, их X плавает на несколько единиц в зависимости от количества
// цифр, а в строке переноса стоит левее. Поэтому ячейка относится к той
// колонке, чей центр к ней ближе, в пределах допуска.
//
// Разбор НИЧЕГО НЕ ТЕРЯЕТ МОЛЧА. Строка, которую мы узнали по признаку
// (дата, «Zw.-Summe», «Übertrag», код товарной группы), но не смогли прочитать
// числами, уезжает в `unreadable` — шлагбаум превратит её в расхождение с
// именем строки. Иначе отказ звучит «итог карты не сходится» вместо «вот эта
// строка не прочиталась», и человек ищет ошибку не там.
import { parseDe } from "../money";
import type { TextPage } from "./hoyer-invoice-text";

/**
 * Подпись из PDF → сравнимый вид (23.09). Разные счета Hoyer печатаются одним
 * шаблоном, но приходят из разных выгрузок: где-то неразрывный пробел, где-то
 * другой дефис (‑ вместо -), где-то «MwSt.» вместо «Mwst». Для смысла это одно
 * и то же слово, а точное сравнение отказывало всему файлу — на калибровке
 * колонок, то есть ещё до первой строки.
 *
 * Числа этим НЕ трогаем: их читает `parseDe`, и там любая вольность опасна.
 */
export function normLabel(s: string): string {
  return s
    .replace(/\u00a0/g, " ")
    .replace(/[\u2010\u2011\u2012\u2013\u2014\u2212]/g, "-")
    .replace(/\s+/g, "")
    .replace(/\.$/, "")
    .toLowerCase();
}

export const HOYER_INVOICE_HEADERS = [
  "Datum", "Zeit", "Tankstelle", "Bezeichnung", "Menge",
  "EP-netto", "EP-brutto", "Mwst", "Netto", "Brutto",
] as const;

export type InvoiceRow = {
  page: number; card: string; date: string; time: string;
  stationRaw: string; productRaw: string; unitRaw: string;
  liters: bigint; netPrice: bigint; grossPrice: bigint | null;
  vatRate: bigint; net: bigint; gross: bigint;
};
export type InvoiceFee = {
  page: number; card: string; labelRaw: string;
  net: bigint; gross: bigint; vatRate: bigint;
};
export type InvoiceSubtotal = { productRaw: string; liters: bigint; net: bigint; gross: bigint };
export type InvoiceBlock = {
  page: number; card: string;
  /**
   * Второе значение строки «Karte: …» — «KURIER 2» у одной фирмы, «2642290» у другой
   * (07.10). Привязка ищет по нему карту, когда номер не нашёл ни одной (`cardByDocLabel`).
   */
  label: string;
  rows: InvoiceRow[]; fees: InvoiceFee[];
  subtotals: InvoiceSubtotal[]; cardTotal: { net: bigint; gross: bigint } | null;
};
export type InvoiceCarry = { page: number; net: bigint; gross: bigint };
export type InvoiceGroup = { code: string; nameRaw: string; liters: bigint; net: bigint; gross: bigint };
/** Строка узнана по признаку, но не прочитана числами. Это расхождение, не мусор. */
export type InvoiceUnreadableKind = "row" | "subtotal" | "carry" | "group";
export type InvoiceUnreadable = { page: number; kind: InvoiceUnreadableKind; where: string; raw: string };
export type InvoiceDoc = {
  invoiceNo: string; partnerNo: string; invoiceDate: string;
  docPeriodFrom: string; docPeriodTo: string;
  blocks: InvoiceBlock[]; carries: InvoiceCarry[]; groups: InvoiceGroup[];
  unreadable: InvoiceUnreadable[];
  totals: { net: bigint | null; vat: bigint | null; gross: bigint | null };
  pages: number;
};

/**
 * Шапка не та — читать нечем. Перечень колонок уходит человеку в отказ.
 *
 * Поля объявлены явно, а не через `constructor(public readonly …)`: Node в
 * режиме снятия типов такой синтаксис отклоняет (ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX),
 * а скрипт сверки счёта запускается простым `node` без сборки.
 */
export class InvoiceLayoutError extends Error {
  readonly expected: string[];
  readonly got: string[];
  constructor(expected: string[], got: string[]) {
    super("invoice_layout");
    this.name = "InvoiceLayoutError";
    this.expected = expected;
    this.got = got;
  }
}
/** Storno и Gutschrift: отрицательных строк модель не держит (см. спек). */
export class CreditNoteError extends Error {
  readonly kindRaw: string;
  constructor(kindRaw: string) {
    super("credit_note");
    this.name = "CreditNoteError";
    this.kindRaw = kindRaw;
  }
}

type Column = "date" | "time" | "station" | "product" | "menge" | "unit"
  | "epnet" | "epgross" | "vat" | "net" | "gross";

/** Порядок колонок в шапке → наши имена. «Menge» несёт ещё и единицу справа. */
const HEADER_TO_COLUMN: Record<string, Column> = {
  Datum: "date", Zeit: "time", Tankstelle: "station", Bezeichnung: "product",
  Menge: "menge", "EP-netto": "epnet", "EP-brutto": "epgross",
  Mwst: "vat", Netto: "net", Brutto: "gross",
};

/** Тот же справочник по нормализованной подписи — им и пользуется калибровка. */
const HEADER_TO_COLUMN_NORM: Record<string, Column> = Object.fromEntries(
  Object.entries(HEADER_TO_COLUMN).map(([label, col]) => [normLabel(label), col]),
) as Record<string, Column>;

/**
 * Высота шапки первой страницы, в которой ищем слово «Storno»/«Gutschrift».
 * Это область названия документа и реквизитов счёта — до таблицы. По всему
 * файлу искать нельзя: в подвале настоящего счёта условия оплаты упоминают
 * Gutschriften, и правильный счёт отклонялся бы как корректировочный.
 */
const CREDIT_HEAD_HEIGHT = 150;

/** «03.09.26» → «2026-09-03». Век у Hoyer двузначный, всегда 20xx. */
function dateOf(raw: string): string | null {
  const m = /^(\d{2})\.(\d{2})\.(\d{2})$/.exec(raw);
  return m ? `20${m[3]}-${m[2]}-${m[1]}` : null;
}
function fullDateOf(raw: string): string | null {
  const m = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(raw);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : null;
}

/** Ячейки строки, отнесённые к колонкам по калибровке шапки. */
function assign(cells: { x: number; s: string }[], anchors: Map<Column, number>): Map<Column, string[]> {
  const out = new Map<Column, string[]>();
  for (const cell of cells) {
    let best: Column | null = null;
    let bestDist = Infinity;
    for (const [col, x] of anchors) {
      const d = Math.abs(cell.x - x);
      if (d < bestDist) { bestDist = d; best = col; }
    }
    // Допуск 26 единиц: шире — это чужая колонка (шаг между соседними ≥ 27).
    if (best && bestDist <= 26) {
      const list = out.get(best) ?? [];
      list.push(cell.s);
      out.set(best, list);
    }
  }
  return out;
}

export function buildInvoiceDoc(pages: TextPage[]): InvoiceDoc {
  const flat = pages.flatMap((p) => p.rows.flatMap((r) => r.cells.map((c) => c.s)));
  const head = flat.join(" ");

  // Только шапка первой страницы: см. CREDIT_HEAD_HEIGHT. Строки страницы
  // отсортированы сверху вниз, поэтому rows[0] — самая верхняя.
  const firstPage = pages[0];
  const topY = firstPage?.rows[0]?.y ?? 0;
  const titleArea = (firstPage?.rows ?? [])
    .filter((r) => r.y >= topY - CREDIT_HEAD_HEIGHT)
    .flatMap((r) => r.cells.map((c) => c.s))
    .join(" ");
  const credit = /\b(Stornorechnung|Storno|Gutschrift|Korrekturrechnung)\b/i.exec(titleArea);
  if (credit) throw new CreditNoteError(credit[1]);

  const invoiceNo = /Rechnungs-Nr\.\s*(\S+)/.exec(head)?.[1] ?? "";
  const partnerNo = /Geschäftspartner-Nr\.\s*(\d+)/.exec(head)?.[1] ?? "";
  const invoiceDate = fullDateOf(/Rechnungsdatum\s*(\d{2}\.\d{2}\.\d{4})/.exec(head)?.[1] ?? "") ?? "";

  // ── Калибровка колонок по первой найденной шапке таблицы ───────────────────
  let anchors: Map<Column, number> | null = null;
  for (const page of pages) {
    for (const row of page.rows) {
      const names = row.cells.map((c) => c.s);
      const normed = names.map(normLabel);
      // Шапку узнаём по СОДЕРЖИМОМУ, а не по тому, что «Datum» стоит первым:
      // в других выгрузках слева от даты попадается пустая или служебная ячейка,
      // и строка шапки просто не находилась — файл отказывался целиком (23.09).
      if (!normed.includes(normLabel("Datum"))) continue;
      const missing = HOYER_INVOICE_HEADERS.filter((h) => !normed.includes(normLabel(h)));
      if (missing.length) throw new InvoiceLayoutError([...HOYER_INVOICE_HEADERS], names);
      const map = new Map<Column, number>();
      for (const cell of row.cells) {
        const col = HEADER_TO_COLUMN_NORM[normLabel(cell.s)];
        if (col) map.set(col, cell.x);
      }
      // Единица стоит сразу правее количества, своей колонки в шапке у неё нет.
      map.set("unit", (map.get("menge") ?? 0) + 21);
      anchors = map;
      break;
    }
    if (anchors) break;
  }
  if (!anchors) throw new InvoiceLayoutError([...HOYER_INVOICE_HEADERS], []);

  const blocks: InvoiceBlock[] = [];
  const carries: InvoiceCarry[] = [];
  const groups: InvoiceGroup[] = [];
  const unreadable: InvoiceUnreadable[] = [];
  const totals: InvoiceDoc["totals"] = { net: null, vat: null, gross: null };
  let block: InvoiceBlock | null = null;
  let inGroups = false;

  for (const page of pages) {
    // Раздел товарных групп живёт на своей странице: на границе закрываем его,
    // чтобы цифровая строка подвала следующей страницы не стала «группой».
    inGroups = false;

    for (const row of page.rows) {
      const lead = row.cells[0]?.s ?? "";
      const cols = assign(row.cells, anchors);
      const one = (c: Column) => cols.get(c)?.[0] ?? "";
      const raw = row.cells.map((c) => c.s).join(" ");
      /** Первое читаемое число строки — запасной путь, когда колонка не опознана. */
      const firstNumber = (): bigint | null => {
        for (const cell of row.cells) {
          const v = parseDe(cell.s);
          if (v !== null) return v;
        }
        return null;
      };

      if (normLabel(lead) === normLabel("Warengruppensummen")) { inGroups = true; continue; }

      // ── Раздел товарных групп ───────────────────────────────────────────────
      // Кончается ДЕТЕРМИНИРОВАННО: на границе страницы (выше) и на первой
      // строке, которая не шапка раздела и не строка группы. Без этого любая
      // цифровая строка подвала (номер клиента, номер страницы) с четырьмя
      // числами становилась поддельной товарной группой.
      if (inGroups) {
        if (normLabel(lead).startsWith(normLabel("Warengruppe"))) continue; // шапка раздела
        if (/^\d+$/.test(lead)) {
          const nameRaw = row.cells[1]?.s ?? "";
          const looksLikeGroup = nameRaw !== "" && parseDe(nameRaw) === null;
          if (looksLikeGroup) {
            const nums = row.cells.map((c) => parseDe(c.s)).filter((v): v is bigint => v !== null);
            // Первое число — код группы, дальше литры, нетто, брутто.
            if (nums.length >= 4) groups.push({ code: lead, nameRaw, liters: nums[1], net: nums[2], gross: nums[3] });
            else unreadable.push({ page: page.page, kind: "group", where: `Warengruppe ${lead} ${nameRaw}`.trim(), raw });
            continue;
          }
        }
        inGroups = false; // раздел закрыт, строка разбирается обычными правилами
      }

      const cardStart = /^Karte:\s*(\S+)\s*(.*)$/.exec(lead);
      if (cardStart) {
        const card = cardStart[1];
        // Второе значение — отдельной ячейкой правее номера; на случай выгрузки, где
        // ячейки склеились, берём и хвост первой. Внутренние пробелы — к одному.
        const label = [cardStart[2], ...row.cells.slice(1).map((c) => c.s)].join(" ").replace(/\s+/g, " ").trim();
        const last = blocks[blocks.length - 1];
        // Hoyer ПЕРЕПЕЧАТЫВАЕТ «Karte: …» после разрыва страницы. Это тот же
        // блок: подытоги и «Summe Karte» напечатаны один раз, в конце. Новый
        // блок начинаем, только если предыдущий уже закрыт своей «Summe» —
        // иначе половина строк осталась бы без подытога (уровни 2 и 3).
        if (last && last.card === card && last.cardTotal === null) { block = last; continue; }
        block = { page: page.page, card, label, rows: [], fees: [], subtotals: [], cardTotal: null };
        blocks.push(block);
        continue;
      }

      const asDate = dateOf(lead);
      if (asDate && block) {
        const liters = parseDe(one("menge"));
        const netPrice = parseDe(one("epnet"));
        const net = parseDe(one("net"));
        const gross = parseDe(one("gross"));
        const vatRate = parseDe(one("vat"));
        if (net === null || gross === null || vatRate === null) {
          // Дата прочиталась, деньги — нет. Раньше строка исчезала, и отказ
          // говорил «итог карты не сходится»; теперь называет саму строку.
          // Голая дата без чисел — это не заправка (подвал, дата поставки),
          // её пропускаем молча.
          const hasNumbers = row.cells.slice(1).some((c) => parseDe(c.s) !== null);
          if (hasNumbers) {
            unreadable.push({
              page: page.page, kind: "row",
              where: `${block.card} · ${asDate} ${one("time")}`.trim(), raw,
            });
          }
          continue;
        }
        if (liters === null || netPrice === null) {
          // В колонке количества или цены ЧТО-ТО напечатано, но не прочиталось —
          // это заправка с испорченными литрами, а не сбор. Раньше она молча
          // становилась сбором: деньги сходились, а литры пропадали (05.10).
          if (one("menge") || one("epnet")) {
            unreadable.push({
              page: page.page, kind: "row",
              where: `${block.card} · ${asDate} ${one("time")}`.trim(), raw,
            });
            continue;
          }
          // Сбор (Servicegebühr, Kartengebühr, Maut): без литров и без цены.
          block.fees.push({ page: page.page, card: block.card, labelRaw: one("station") || one("product"), net, gross, vatRate });
          continue;
        }
        block.rows.push({
          page: page.page, card: block.card, date: asDate, time: one("time"),
          stationRaw: one("station"), productRaw: one("product"), unitRaw: one("unit"),
          liters, netPrice, grossPrice: parseDe(one("epgross")), vatRate, net, gross,
        });
        continue;
      }

      if (normLabel(lead).startsWith(normLabel("Zw.-Summe"))) {
        const liters = parseDe(one("menge"));
        const net = parseDe(one("net"));
        const gross = parseDe(one("gross"));
        if (block && liters !== null && net !== null && gross !== null) {
          block.subtotals.push({ productRaw: one("product"), liters, net, gross });
        } else if (liters === null || net === null || gross === null) {
          // Потерянный подытог забирает с собой и проверку, которую он ведёт.
          // Признак «Zw.-Summe» проверяем БЕЗ условия на открытый блок, как и у
          // «Übertrag»: непрочитанная печатная величина остаётся расхождением
          // даже там, где мы не поняли, к какой карте она относится, — иначе
          // отказ снова звучит «итог не сходится» вместо имени строки.
          unreadable.push({
            page: page.page, kind: "subtotal",
            where: `${block ? block.card : `стр. ${page.page}`} · ${one("product")}`.trim(), raw,
          });
        }
        continue;
      }

      // «Summe» или «Summe Karte …»: подпись итога карты у разных выгрузок разная,
      // а без неё карта теперь отклоняется («Summe Karte» — проверка того, что
      // заправка у своей машины). Второй «Summe…» тот же блок не перезаписывает.
      if (normLabel(lead).startsWith(normLabel("Summe")) && block) {
        const net = parseDe(one("net"));
        const gross = parseDe(one("gross"));
        if (net !== null && gross !== null && block.cardTotal === null) block.cardTotal = { net, gross };
        continue;
      }

      if (normLabel(lead) === normLabel("Übertrag")) {
        // Колонка налога в переносе ОБРЕЗАНА вёрсткой («1.102,6»), её не берём.
        const net = parseDe(one("net"));
        const gross = parseDe(one("gross"));
        if (net !== null && gross !== null) carries.push({ page: page.page, net, gross });
        else unreadable.push({ page: page.page, kind: "carry", where: `стр. ${page.page}`, raw });
        continue;
      }

      // Итоги документа берём ПО КАЛИБРОВАННОЙ КОЛОНКЕ, а не по номеру ячейки:
      // второй текстовой ячейки в строке («netto», «EUR») достаточно, чтобы
      // cells[1] перестал быть числом и правильный счёт был отклонён.
      if (normLabel(lead).startsWith(normLabel("Warenwert"))) {
        totals.net = parseDe(one("net")) ?? firstNumber();
        continue;
      }
      if (normLabel(lead).startsWith(normLabel("Umsatzsteuer"))) {
        const nums = row.cells.map((c) => parseDe(c.s)).filter((v): v is bigint => v !== null);
        // Счёт со смешанными ставками печатает ПО СТРОКЕ НА СТАВКУ — складываем,
        // а не перезаписываем: иначе в итоге остаётся налог последней ставки.
        if (nums.length) totals.vat = (totals.vat ?? 0n) + nums[nums.length - 1];
        continue;
      }
      if (normLabel(lead).startsWith(normLabel("Rechnungsbetrag"))) {
        totals.gross = parseDe(one("gross")) ?? firstNumber();
        continue;
      }
    }
  }

  const dates = blocks.flatMap((b) => b.rows.map((r) => r.date)).sort();
  return {
    invoiceNo, partnerNo, invoiceDate,
    docPeriodFrom: dates[0] ?? "", docPeriodTo: dates[dates.length - 1] ?? "",
    blocks, carries, groups, unreadable, totals, pages: pages.length,
  };
}
