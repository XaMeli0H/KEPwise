import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { INVOICE_FIXTURE } from "./__fixtures__/path";
import { readInvoiceTextPages, type TextPage, type TextRow } from "./hoyer-invoice-text";
import { CreditNoteError, InvoiceLayoutError, buildInvoiceDoc, normLabel } from "./hoyer-invoice-doc";

const doc = async () => buildInvoiceDoc(await readInvoiceTextPages(readFileSync(INVOICE_FIXTURE)));

describe("buildInvoiceDoc", () => {
  it("шапка документа: номер, партнёр, дата", async () => {
    const d = await doc();
    expect(d.invoiceNo).toBe("D900001");
    expect(d.partnerNo).toBe("925131");
    expect(d.invoiceDate).toBe("2026-09-15");
    expect(d.pages).toBe(2);
  });

  it("блоки карт со своими строками и подытогами", async () => {
    const d = await doc();
    expect(d.blocks.map((b) => b.card)).toEqual(["482682", "482922", "482924"]);
    expect(d.blocks[0].rows).toHaveLength(2);
    expect(d.blocks[0].subtotals).toEqual([
      { productRaw: "Diesel", liters: 104_390_000n, net: 199_740_000n, gross: 237_690_000n },
    ]);
    expect(d.blocks[0].cardTotal).toEqual({ net: 199_740_000n, gross: 237_690_000n });
  });

  it("строка заправки разобрана по колонкам, включая обе записи единицы", async () => {
    const d = await doc();
    const first = d.blocks[0].rows[0];
    expect(first).toMatchObject({
      date: "2026-09-03", time: "16:27", stationRaw: "Großbeeren", productRaw: "Diesel",
      unitRaw: "Liter", liters: 48_050_000n, netPrice: 1_913_400n, vatRate: 19_000_000n,
      net: 91_940_000n, gross: 109_410_000n,
    });
    // Цена брутто — своя колонка, а не производная: её тоже читаем.
    expect(first.grossPrice).toBe(2_276_900n);
    expect(d.blocks[1].rows[0].unitRaw).toBe("l");
  });

  it("строка сбора не заправка: без литров, в fees, а не в rows", async () => {
    const d = await doc();
    const block = d.blocks.find((b) => b.card === "482924")!;
    expect(block.rows).toHaveLength(1);
    expect(block.fees).toHaveLength(1);
    expect(block.fees[0]).toMatchObject({ net: 2_000_000n, gross: 2_380_000n });
  });

  it("перенос страницы и итоги документа", async () => {
    const d = await doc();
    expect(d.carries).toEqual([{ page: 2, net: 287_600_000n, gross: 342_250_000n }]);
    expect(d.totals).toEqual({ net: 297_250_000n, vat: 56_480_000n, gross: 353_730_000n });
  });

  it("товарные группы — все строки Warengruppensummen", async () => {
    const d = await doc();
    expect(d.groups).toEqual([
      { code: "3", nameRaw: "DIESEL", liters: 150_190_000n, net: 287_600_000n, gross: 342_250_000n },
      { code: "4", nameRaw: "ADBLUE", liters: 9_000_000n, net: 7_650_000n, gross: 9_100_000n },
    ]);
  });

  it("на целой опоре непрочитанных строк нет вовсе", async () => {
    const d = await doc();
    expect(d.unreadable).toEqual([]);
  });

  it("период документа — крайние даты строк, а не календарь", async () => {
    const d = await doc();
    expect(d.docPeriodFrom).toBe("2026-09-03");
    expect(d.docPeriodTo).toBe("2026-09-09");
  });

  it("корректировочный счёт отклоняется по имени", () => {
    const pages: TextPage[] = [{ page: 1, rows: [
      { y: 800, cells: [{ x: 45, s: "Stornorechnung" }] },
      { y: 780, cells: [{ x: 45, s: "Rechnungs-Nr. D900002" }] },
    ] }];
    expect(() => buildInvoiceDoc(pages)).toThrow(CreditNoteError);
  });

  it("незнакомая шапка — отказ с перечнем ожидаемых колонок", () => {
    const pages: TextPage[] = [{ page: 1, rows: [
      { y: 800, cells: [{ x: 45, s: "Rechnungs-Nr. D900003" }] },
      { y: 545, cells: [{ x: 45, s: "Datum" }, { x: 90, s: "Menge" }] },
    ] }];
    expect(() => buildInvoiceDoc(pages)).toThrow(InvoiceLayoutError);
  });
});

// ── Вёрстка, которой в опоре нет ─────────────────────────────────────────────
// Опора — один конкретный счёт. Всё, что она не выражает (карта через разрыв
// страницы, подвал с цифрами, две ставки НДС, нечитаемая строка), собираем
// строками текста руками: координаты взяты из опоры, поэтому калибровка
// колонок работает ровно как на настоящем файле.

/** Координаты шапки таблицы — как в опоре. */
const HEADER: TextRow = { y: 542, cells: [
  { x: 45, s: "Datum" }, { x: 70.5, s: "Zeit" }, { x: 87.7, s: "Tankstelle" }, { x: 178.5, s: "Bezeichnung" },
  { x: 250.5, s: "Menge" }, { x: 281.2, s: "EP-netto" }, { x: 308.2, s: "EP-brutto" }, { x: 388.5, s: "Mwst" },
  { x: 422.2, s: "Netto" }, { x: 450, s: "Brutto" },
] };

type TxSpec = {
  date: string; time?: string; station?: string; product?: string; menge?: string; unit?: string;
  epnet?: string; epgross?: string; vat?: string; net?: string; gross?: string;
};
/** Строка заправки: ячейки стоят там же, где в опоре. */
const tx = (y: number, s: TxSpec): TextRow => {
  const at: [number, string | undefined][] = [
    [45, s.date], [70.5, s.time], [87.7, s.station], [178.5, s.product],
    [255.7, s.menge], [271.5, s.unit], [288, s.epnet], [318, s.epgross],
    [389.2, s.vat], [424.5, s.net], [452.2, s.gross],
  ];
  return { y, cells: at.filter((p): p is [number, string] => p[1] !== undefined).map(([x, v]) => ({ x, s: v })) };
};
const sub = (y: number, product: string, menge: string, net: string, gross: string): TextRow => ({
  y, cells: [
    { x: 45, s: "Zw.-Summe" }, { x: 178.5, s: product }, { x: 253.5, s: menge },
    { x: 424.5, s: net }, { x: 452.2, s: gross },
  ],
});
const cardSum = (y: number, card: string, net: string, gross: string): TextRow => ({
  y, cells: [
    { x: 45, s: "Summe" }, { x: 71.2, s: `Karte: ${card}` }, { x: 424.5, s: net }, { x: 452.2, s: gross },
  ],
});
const groupRow = (y: number, code: string, name: string, menge: string, net: string, gross: string): TextRow => ({
  y, cells: [
    { x: 45, s: code }, { x: 71.2, s: name }, { x: 252, s: menge }, { x: 361.5, s: "Liter" },
    { x: 365.2, s: net }, { x: 390, s: "EUR" }, { x: 462.7, s: gross }, { x: 487.5, s: "EUR" },
  ],
});
const GROUPS_HEAD: TextRow[] = [
  { y: 300, cells: [{ x: 45, s: "Warengruppensummen" }] },
  { y: 288, cells: [{ x: 45, s: "Warengruppe" }, { x: 255, s: "Menge" }, { x: 375, s: "Netto" }, { x: 472.5, s: "Brutto" }] },
];
const TITLE: TextRow[] = [
  { y: 791, cells: [{ x: 45, s: "Rechnung" }] },
  { y: 723.5, cells: [{ x: 322.5, s: "Rechnungs-Nr. D900001" }] },
];

describe("buildInvoiceDoc: вёрстка, которой в опоре нет", () => {
  it("карта через разрыв страницы: шапка «Karte:» перепечатана — блок один", () => {
    const pages: TextPage[] = [
      { page: 1, rows: [...TITLE, HEADER, { y: 517, cells: [{ x: 45, s: "Karte: 482682" }] },
        tx(504, { date: "03.09.26", time: "16:27", station: "Großbeeren", product: "Diesel", menge: "10,00", unit: "Liter", epnet: "2,0000", epgross: "2,3800", vat: "19,00", net: "20,00", gross: "23,80" }),
      ] },
      { page: 2, rows: [
        { y: 768, cells: [{ x: 45, s: "Datum" }, { x: 70.5, s: "Zeit" }, { x: 87.7, s: "Tankstelle" }, { x: 178.5, s: "Bezeichnung" }, { x: 250.5, s: "Menge" }, { x: 281.2, s: "EP-netto" }, { x: 308.2, s: "EP-brutto" }, { x: 388.5, s: "Mwst" }, { x: 422.2, s: "Netto" }, { x: 450, s: "Brutto" }] },
        { y: 752, cells: [{ x: 45, s: "Übertrag" }, { x: 420, s: "20,00" }, { x: 447.7, s: "23,80" }] },
        { y: 731, cells: [{ x: 45, s: "Karte: 482682" }] },
        tx(718, { date: "04.09.26", time: "08:00", station: "Wildau (AP)", product: "Diesel", menge: "5,00", unit: "l", epnet: "2,0000", epgross: "2,3800", vat: "19,00", net: "10,00", gross: "11,90" }),
        sub(705, "Diesel", "15,00", "30,00", "35,70"),
        cardSum(692, "482682", "30,00", "35,70"),
      ] },
    ];
    const d = buildInvoiceDoc(pages);
    expect(d.blocks).toHaveLength(1);
    expect(d.blocks[0].page).toBe(1); // страница ПЕРВОЙ половины блока
    expect(d.blocks[0].rows.map((r) => r.page)).toEqual([1, 2]);
    expect(d.blocks[0].subtotals).toHaveLength(1);
    expect(d.blocks[0].cardTotal).toEqual({ net: 30_000_000n, gross: 35_700_000n });
    expect(d.unreadable).toEqual([]);
  });

  // Второе значение строки карты (07.10): «KURIER 2» у одной фирмы, «2642290» у другой —
  // по нему находится карта, заведённая не по номеру. В настоящих счетах обеих фирм оно
  // стоит отдельной ячейкой на x≈140.
  it("второе значение строки «Karte:» — метка блока, перепечатка после разрыва её не теряет", () => {
    const pages: TextPage[] = [
      { page: 1, rows: [...TITLE, HEADER, { y: 517, cells: [{ x: 45, s: "Karte: 482856" }, { x: 140, s: "2642290" }] },
        tx(504, { date: "03.09.26", time: "16:27", station: "Großbeeren", product: "Diesel", menge: "10,00", unit: "Liter", epnet: "2,0000", epgross: "2,3800", vat: "19,00", net: "20,00", gross: "23,80" }),
      ] },
      { page: 2, rows: [
        HEADER,
        { y: 731, cells: [{ x: 45, s: "Karte: 482856" }, { x: 140, s: "2642290" }] },
        tx(718, { date: "04.09.26", time: "08:00", station: "Wildau (AP)", product: "Diesel", menge: "5,00", unit: "l", epnet: "2,0000", epgross: "2,3800", vat: "19,00", net: "10,00", gross: "11,90" }),
        sub(705, "Diesel", "15,00", "30,00", "35,70"),
        cardSum(692, "482856", "30,00", "35,70"),
        { y: 670, cells: [{ x: 45, s: "Karte: 482682" }, { x: 140, s: "KURIER" }, { x: 160, s: "2" }] },
        { y: 650, cells: [{ x: 45, s: "Karte: 482922   KURIER 1" }] },
        { y: 630, cells: [{ x: 45, s: "Karte: 482924" }] },
      ] },
    ];
    const d = buildInvoiceDoc(pages);
    expect(d.blocks.map((b) => [b.card, b.label])).toEqual([
      ["482856", "2642290"],
      ["482682", "KURIER 2"], // разбито на две ячейки — склеено одним пробелом
      ["482922", "KURIER 1"], // склеено в одну ячейку с номером
      ["482924", ""], // второго значения нет — пусто, а не номер
    ]);
  });

  it("та же карта после своей «Summe» — это уже другой блок", () => {
    const pages: TextPage[] = [{ page: 1, rows: [...TITLE, HEADER,
      { y: 517, cells: [{ x: 45, s: "Karte: 482682" }] },
      tx(504, { date: "03.09.26", time: "16:27", product: "Diesel", menge: "10,00", unit: "Liter", epnet: "2,0000", vat: "19,00", net: "20,00", gross: "23,80" }),
      sub(492, "Diesel", "10,00", "20,00", "23,80"),
      cardSum(479, "482682", "20,00", "23,80"),
      { y: 466, cells: [{ x: 45, s: "Karte: 482682" }] },
      tx(453, { date: "04.09.26", time: "08:00", product: "Diesel", menge: "5,00", unit: "Liter", epnet: "2,0000", vat: "19,00", net: "10,00", gross: "11,90" }),
    ] }];
    const d = buildInvoiceDoc(pages);
    expect(d.blocks).toHaveLength(2);
  });

  it("цифровая строка подвала не становится товарной группой", () => {
    const pages: TextPage[] = [{ page: 1, rows: [...TITLE, HEADER,
      ...GROUPS_HEAD,
      groupRow(277, "3", "DIESEL", "15,00", "30,00", "35,70"),
      { y: 120, cells: [{ x: 45, s: "Wilhelm Hoyer B.V. & Co. KG" }, { x: 400, s: "Seite" }] },
      // Подвал: номер клиента, «von», номер страницы, год — четыре числа и
      // цифровая первая ячейка. Раздел групп уже закрыт, и подделкой не станет.
      { y: 108, cells: [{ x: 45, s: "925131" }, { x: 178.5, s: "von" }, { x: 300, s: "6" }, { x: 400, s: "2026" }, { x: 450, s: "14" }] },
    ] }];
    const d = buildInvoiceDoc(pages);
    expect(d.groups).toEqual([
      { code: "3", nameRaw: "DIESEL", liters: 15_000_000n, net: 30_000_000n, gross: 35_700_000n },
    ]);
    expect(d.unreadable).toEqual([]);
  });

  it("строка товарной группы без чисел — расхождение, а не пропуск", () => {
    const pages: TextPage[] = [{ page: 1, rows: [...TITLE, HEADER,
      ...GROUPS_HEAD,
      { y: 277, cells: [{ x: 45, s: "3" }, { x: 71.2, s: "DIESEL" }, { x: 252, s: "15,00" }] },
    ] }];
    const d = buildInvoiceDoc(pages);
    expect(d.groups).toEqual([]);
    expect(d.unreadable).toEqual([
      { page: 1, kind: "group", where: "Warengruppe 3 DIESEL", raw: "3 DIESEL 15,00" },
    ]);
  });

  it("нечитаемые подытог и перенос уезжают в unreadable, а не в тишину", () => {
    const pages: TextPage[] = [{ page: 1, rows: [...TITLE, HEADER,
      { y: 517, cells: [{ x: 45, s: "Karte: 482682" }] },
      tx(504, { date: "03.09.26", time: "16:27", product: "Diesel", menge: "10,00", unit: "Liter", epnet: "2,0000", vat: "19,00", net: "20,00", gross: "23,80" }),
      sub(492, "Diesel", "10,00", "20,00x", "23,80"),
      { y: 479, cells: [{ x: 45, s: "Übertrag" }, { x: 420, s: "n/a" }, { x: 447.7, s: "23,80" }] },
    ] }];
    const d = buildInvoiceDoc(pages);
    expect(d.blocks[0].subtotals).toEqual([]);
    expect(d.carries).toEqual([]);
    expect(d.unreadable.map((u) => u.kind)).toEqual(["subtotal", "carry"]);
    expect(d.unreadable[0].where).toBe("482682 · Diesel");
  });

  it("нечитаемый подытог до первой «Karte:» называет страницу, а не молчит", () => {
    // Блока ещё нет — раньше такая строка исчезала вместе со своей проверкой,
    // потому что признак «Zw.-Summe» рассматривался только внутри блока.
    const pages: TextPage[] = [{ page: 1, rows: [...TITLE, HEADER,
      sub(517, "Diesel", "10,00", "2O,OO", "23,80"),
    ] }];
    const d = buildInvoiceDoc(pages);
    expect(d.unreadable).toEqual([
      { page: 1, kind: "subtotal", where: "стр. 1 · Diesel", raw: "Zw.-Summe Diesel 10,00 2O,OO 23,80" },
    ]);
  });

  it("строка заправки с нечитаемыми деньгами названа по карте, дате и времени", () => {
    const pages: TextPage[] = [{ page: 1, rows: [...TITLE, HEADER,
      { y: 517, cells: [{ x: 45, s: "Karte: 482682" }] },
      tx(504, { date: "03.09.26", time: "16:27", product: "Diesel", menge: "10,00", unit: "Liter", epnet: "2,0000", vat: "19,00", net: "2O,OO", gross: "23,80" }),
    ] }];
    const d = buildInvoiceDoc(pages);
    expect(d.blocks[0].rows).toEqual([]);
    expect(d.blocks[0].fees).toEqual([]);
    expect(d.unreadable).toHaveLength(1);
    expect(d.unreadable[0]).toMatchObject({ kind: "row", where: "482682 · 2026-09-03 16:27" });
  });

  it("голая дата без чисел (подвал, дата поставки) — не строка заправки", () => {
    const pages: TextPage[] = [{ page: 1, rows: [...TITLE, HEADER,
      { y: 517, cells: [{ x: 45, s: "Karte: 482682" }] },
      { y: 504, cells: [{ x: 45, s: "15.09.26" }] },
    ] }];
    expect(buildInvoiceDoc(pages).unreadable).toEqual([]);
  });

  it("итоги читаются по колонке, а не по номеру ячейки", () => {
    const pages: TextPage[] = [{ page: 1, rows: [...TITLE, HEADER,
      // Вторая ТЕКСТОВАЯ ячейка в строке итога: «netto», «EUR». По cells[1]
      // значение получалось null, и правильный счёт уходил в отказ.
      { y: 300, cells: [{ x: 45, s: "Warenwert" }, { x: 178.5, s: "netto" }, { x: 487.5, s: "297,25" }, { x: 525, s: "EUR" }] },
      { y: 288, cells: [{ x: 45, s: "Umsatzsteuer (1) 19,00% auf 297,25" }, { x: 180, s: "€ netto" }, { x: 491.2, s: "56,48" }, { x: 525, s: "EUR" }] },
      { y: 276, cells: [{ x: 45, s: "Rechnungsbetrag:" }, { x: 178.5, s: "brutto" }, { x: 487.5, s: "353,73" }, { x: 525, s: "EUR" }] },
    ] }];
    expect(buildInvoiceDoc(pages).totals).toEqual({ net: 297_250_000n, vat: 56_480_000n, gross: 353_730_000n });
  });

  it("две строки Umsatzsteuer складываются, а не перезаписывают друг друга", () => {
    const pages: TextPage[] = [{ page: 1, rows: [...TITLE, HEADER,
      { y: 300, cells: [{ x: 45, s: "Warenwert (netto)" }, { x: 487.5, s: "30,00" }, { x: 525, s: "EUR" }] },
      { y: 288, cells: [{ x: 45, s: "Umsatzsteuer (1) 19,00% auf 20,00" }, { x: 180, s: "€ netto" }, { x: 491.2, s: "3,80" }] },
      { y: 276, cells: [{ x: 45, s: "Umsatzsteuer (2) 7,00% auf 10,00" }, { x: 180, s: "€ netto" }, { x: 491.2, s: "0,70" }] },
      { y: 264, cells: [{ x: 45, s: "Rechnungsbetrag:" }, { x: 487.5, s: "34,50" }, { x: 525, s: "EUR" }] },
    ] }];
    expect(buildInvoiceDoc(pages).totals.vat).toBe(4_500_000n);
  });

  it("слово Gutschrift в подвале не делает счёт корректировочным", () => {
    const pages: TextPage[] = [
      { page: 1, rows: [...TITLE, HEADER,
        { y: 517, cells: [{ x: 45, s: "Karte: 482682" }] },
        tx(504, { date: "03.09.26", time: "16:27", product: "Diesel", menge: "10,00", unit: "Liter", epnet: "2,0000", vat: "19,00", net: "20,00", gross: "23,80" }),
      ] },
      { page: 2, rows: [
        { y: 120, cells: [{ x: 45, s: "Zahlungsbedingungen: Gutschrift innerhalb 14 Tagen" }] },
      ] },
    ];
    expect(() => buildInvoiceDoc(pages)).not.toThrow();
    expect(buildInvoiceDoc(pages).blocks[0].rows).toHaveLength(1);
  });
});

describe("терпимость к печати (23.09)", () => {
  it("неразрывный пробел, другой дефис и точка в подписи — та же колонка", () => {
    // Счета печатаются одним шаблоном, но приходят из разных выгрузок: точное
    // сравнение отказывало всему файлу ещё на калибровке колонок.
    expect(normLabel("EP‑netto")).toBe(normLabel("EP-netto"));
    expect(normLabel("MwSt.")).toBe(normLabel("Mwst"));
    expect(normLabel("Zw. -Summe")).toBe(normLabel("Zw.-Summe"));
    expect(normLabel(" Übertrag ")).toBe(normLabel("Übertrag"));
  });

  it("разные слова остаются разными", () => {
    expect(normLabel("Netto")).not.toBe(normLabel("Brutto"));
    expect(normLabel("EP-netto")).not.toBe(normLabel("Netto"));
  });
});
