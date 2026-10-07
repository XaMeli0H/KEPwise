// src/lib/fuel-audit/providers/hoyer-invoice-verify.test.ts
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { mulMicro, toCents } from "../money";
import { INVOICE_FIXTURE } from "./__fixtures__/path";
import { readInvoiceTextPages } from "./hoyer-invoice-text";
import {
  buildInvoiceDoc,
  type InvoiceBlock, type InvoiceCarry, type InvoiceDoc, type InvoiceFee,
  type InvoiceGroup, type InvoiceRow,
} from "./hoyer-invoice-doc";
import { verifyInvoiceDoc } from "./hoyer-invoice-verify";

const load = async (): Promise<InvoiceDoc> =>
  buildInvoiceDoc(await readInvoiceTextPages(readFileSync(INVOICE_FIXTURE)));
/** Глубокая копия структуры с bigint: JSON её не умеет. */
const clone = (d: InvoiceDoc): InvoiceDoc => structuredClone(d);

describe("verifyInvoiceDoc", () => {
  it("целый счёт проходит все пять уровней", async () => {
    expect(verifyInvoiceDoc(await load())).toEqual([]);
  });

  it("уровень 1: сдвиг количества ловится по правдоподобию строки", async () => {
    const d = clone(await load());
    d.blocks[0].rows[0].liters += 1_000_000n;
    const issues = verifyInvoiceDoc(d);
    expect(issues.some((i) => i.level === 1)).toBe(true);
  });

  it("уровень 1: расхождение в ОДИН цент — не ошибка (kaufmännische Rundung)", async () => {
    const d = clone(await load());
    d.blocks[0].rows[0].net += 10_000n; // ровно цент
    expect(verifyInvoiceDoc(d).some((i) => i.level === 1)).toBe(false);
  });

  it("уровень 1: допуск строки держит обе стороны — цент да, два цента нет", async () => {
    const minusOne = clone(await load());
    minusOne.blocks[0].rows[0].net -= 10_000n;
    expect(verifyInvoiceDoc(minusOne).some((i) => i.code === "rowNet")).toBe(false);

    const plusTwo = clone(await load());
    plusTwo.blocks[0].rows[0].net += 20_000n;
    expect(verifyInvoiceDoc(plusTwo).some((i) => i.code === "rowNet")).toBe(true);

    const minusTwo = clone(await load());
    minusTwo.blocks[0].rows[0].net -= 20_000n;
    expect(verifyInvoiceDoc(minusTwo).some((i) => i.code === "rowNet")).toBe(true);
  });

  it("уровень 2: сдвиг на цент ловится подытогом блока", async () => {
    const d = clone(await load());
    d.blocks[0].rows[0].gross += 10_000n;
    const issues = verifyInvoiceDoc(d);
    expect(issues.some((i) => i.level === 2)).toBe(true);
  });

  it("уровень 2: потерянная строка", async () => {
    const d = clone(await load());
    d.blocks[0].rows.splice(1, 1);
    expect(verifyInvoiceDoc(d).some((i) => i.level === 2)).toBe(true);
  });

  it("уровень 3: потерянный блок ломает перенос страницы", async () => {
    const d = clone(await load());
    d.blocks.splice(1, 1);
    expect(verifyInvoiceDoc(d).some((i) => i.level === 3)).toBe(true);
  });

  it("уровень 4: литры сверяются ПО КАЖДОЙ товарной группе", async () => {
    const d = clone(await load());
    d.groups[1].liters += 1_000_000n; // AdBlue
    const issues = verifyInvoiceDoc(d);
    expect(issues.some((i) => i.level === 4 && i.where.includes("ADBLUE"))).toBe(true);
  });

  it("уровень 4: сборы входят в итог документа, но не в литры", async () => {
    const d = clone(await load());
    d.blocks[2].fees = [];
    const issues = verifyInvoiceDoc(d);
    expect(issues.some((i) => i.level === 4 && i.code === "totalNet")).toBe(true);
    expect(issues.some((i) => i.level === 4 && i.code === "totalGross")).toBe(true);
    // Литры сбор не несёт: сверка по товарным группам остаётся чистой.
    expect(issues.some((i) => i.code === "groupLiters")).toBe(false);
  });

  it("уровень 5: НДС от нетто документа", async () => {
    const d = clone(await load());
    d.totals.vat = 99_990_000n;
    expect(verifyInvoiceDoc(d).some((i) => i.level === 5)).toBe(true);
  });

  it("итог нетто: допуск два цента, больше — ошибка", async () => {
    // Два цента прибавляем к ПЕРЕСЧЁТУ, а не к напечатанному итогу: печатные
    // итоги сверяются между собой (нетто + налог = брутто), и сдвинутый
    // Warenwert теперь сам по себе расхождение. Поэтому цену двух строк
    // поднимаем ровно настолько, чтобы каждая осталась в своём допуске
    // (цент), а сумма разошлась с напечатанной на два цента.
    const ok = clone(await load());
    ok.blocks[0].rows[0].netPrice = 1_913_600n;
    ok.blocks[0].rows[1].netPrice = 1_913_550n;
    expect(verifyInvoiceDoc(ok)).toEqual([]);

    const bad = clone(await load());
    bad.totals.net! += 30_000n;
    expect(verifyInvoiceDoc(bad).some((i) => i.code === "totalNet")).toBe(true);
  });

  it("итог брутто: допуска нет вовсе", async () => {
    const d = clone(await load());
    d.totals.gross! += 10_000n;
    expect(verifyInvoiceDoc(d).some((i) => i.code === "totalGross")).toBe(true);
  });

  it("нет итогов вовсе — это тоже расхождение, а не «всё хорошо»", async () => {
    const d = clone(await load());
    d.totals = { net: null, vat: null, gross: null };
    const codes = verifyInvoiceDoc(d).map((i) => i.code);
    expect(codes).toContain("totalNetMissing");
    expect(codes).toContain("totalGrossMissing");
    expect(codes).toContain("vatMissing");
  });

  it("нечитаемая строка называет себя, а не прячется за итогом карты", async () => {
    const d = clone(await load());
    d.unreadable = [{ page: 1, kind: "row", where: "482682 · 2026-09-03 16:27", raw: "03.09.26 16:27 2O,OO" }];
    const issue = verifyInvoiceDoc(d).find((i) => i.code === "rowUnreadable");
    expect(issue).toBeDefined();
    expect(issue!.level).toBe(1);
    expect(issue!.where).toBe("482682 · 2026-09-03 16:27");
  });
});

// ── Счёт, собранный руками ───────────────────────────────────────────────────
// Опора — один конкретный счёт: в ней одна ставка НДС, один продукт на блок и
// ни одной карты через разрыв страницы. Всё это счёт Hoyer печатает, и
// шлагбаум обязан пропускать такие счета и ловить их поломки. Поэтому здесь
// документ собирается из чисел, которые сходятся до цента точно.

const sumB = (xs: bigint[]) => xs.reduce((s, x) => s + x, 0n);
const VAT19 = 19_000_000n;
const VAT7 = 7_000_000n;

type RowSpec = {
  page?: number; card?: string; date?: string; time?: string; product?: string;
  liters: bigint; price: bigint; vat?: bigint; net: bigint; gross: bigint;
};
const row = (s: RowSpec): InvoiceRow => ({
  page: s.page ?? 1, card: s.card ?? "482682", date: s.date ?? "2026-09-03", time: s.time ?? "10:00",
  stationRaw: "Großbeeren", productRaw: s.product ?? "Diesel", unitRaw: "Liter",
  liters: s.liters, netPrice: s.price, grossPrice: null, vatRate: s.vat ?? VAT19,
  net: s.net, gross: s.gross,
});

/** Блок карты с подытогом на КАЖДЫЙ продукт и итогом, включающим сборы. */
const blockOf = (
  card: string,
  rows: InvoiceRow[],
  opts: { page?: number; fees?: InvoiceFee[]; subName?: (product: string) => string } = {},
): InvoiceBlock => {
  const fees = opts.fees ?? [];
  const byProduct = new Map<string, InvoiceRow[]>();
  for (const r of rows) byProduct.set(r.productRaw, [...(byProduct.get(r.productRaw) ?? []), r]);
  return {
    page: opts.page ?? 1, card, label: "", rows, fees,
    subtotals: [...byProduct.entries()].map(([product, rs]) => ({
      productRaw: opts.subName ? opts.subName(product) : product,
      liters: sumB(rs.map((r) => r.liters)),
      net: sumB(rs.map((r) => r.net)),
      gross: sumB(rs.map((r) => r.gross)),
    })),
    cardTotal: {
      net: sumB([...rows.map((r) => r.net), ...fees.map((f) => f.net)]),
      gross: sumB([...rows.map((r) => r.gross), ...fees.map((f) => f.gross)]),
    },
  };
};

/** Документ из блоков: итоги и товарные группы считаются от строк, поэтому
 *  счёт ЦЕЛЫЙ — каждый тест ломает ровно одну вещь и видит ровно её. */
const docOf = (blocks: InvoiceBlock[], carries: InvoiceCarry[] = []): InvoiceDoc => {
  const rows = blocks.flatMap((b) => b.rows);
  const fees = blocks.flatMap((b) => b.fees);
  const byRate = new Map<bigint, bigint>();
  for (const x of [...rows, ...fees]) byRate.set(x.vatRate, (byRate.get(x.vatRate) ?? 0n) + x.net);
  const byProduct = new Map<string, InvoiceRow[]>();
  for (const r of rows) {
    const name = r.productRaw.toUpperCase(); // Hoyer печатает группы заглавными
    byProduct.set(name, [...(byProduct.get(name) ?? []), r]);
  }
  const groups: InvoiceGroup[] = [...byProduct.entries()].map(([nameRaw, rs], i) => ({
    code: String(i + 3), nameRaw,
    liters: sumB(rs.map((r) => r.liters)),
    net: sumB(rs.map((r) => r.net)),
    gross: sumB(rs.map((r) => r.gross)),
  }));
  const dates = rows.map((r) => r.date).sort();
  return {
    invoiceNo: "D900001", partnerNo: "925131", invoiceDate: "2026-09-15",
    docPeriodFrom: dates[0] ?? "", docPeriodTo: dates[dates.length - 1] ?? "",
    blocks, carries, groups, unreadable: [],
    totals: {
      net: sumB([...rows.map((r) => r.net), ...fees.map((f) => f.net)]),
      vat: sumB([...byRate.entries()].map(([rate, net]) => toCents(mulMicro(net, rate / 100n)))),
      gross: sumB([...rows.map((r) => r.gross), ...fees.map((f) => f.gross)]),
    },
    pages: Math.max(1, ...rows.map((r) => r.page), ...fees.map((f) => f.page), ...carries.map((c) => c.page)),
  };
};

const DIESEL_20 = { liters: 10_000_000n, price: 2_000_000n, net: 20_000_000n, gross: 23_800_000n };
const DIESEL_10 = { liters: 5_000_000n, price: 2_000_000n, net: 10_000_000n, gross: 11_900_000n };
const ADBLUE_10 = { product: "AdBlue", liters: 20_000_000n, price: 500_000n, net: 10_000_000n, gross: 11_900_000n };

describe("verifyInvoiceDoc: счёт, которого в опоре нет", () => {
  it("собранный руками счёт цел — сверять есть от чего", () => {
    expect(verifyInvoiceDoc(docOf([blockOf("482682", [row(DIESEL_20)])]))).toEqual([]);
  });

  it("блок с двумя продуктами: у каждого свой подытог", () => {
    const whole = docOf([blockOf("482682", [row(DIESEL_20), row(ADBLUE_10)])]);
    expect(verifyInvoiceDoc(whole)).toEqual([]);

    // Потерялся ОДИН подытог из двух. Раньше расхождения не было вовсе:
    // проверка спрашивала только «есть ли хоть один подытог».
    const lost = clone(whole);
    lost.blocks[0].subtotals = lost.blocks[0].subtotals.filter((st) => st.productRaw !== "AdBlue");
    const issues = verifyInvoiceDoc(lost);
    expect(issues.some((i) => i.level === 2 && i.code === "subMissingProduct" && i.where.includes("ADBLUE"))).toBe(true);
    expect(issues.some((i) => i.code === "subMissing")).toBe(false); // подытог-то есть
  });

  it("карта через разрыв страницы: перенос считается по странице строки", () => {
    const block = blockOf("482682", [
      row({ ...DIESEL_20, page: 1 }),
      row({ ...DIESEL_10, page: 2, date: "2026-09-04" }),
    ], { page: 1 });
    const whole = docOf([block], [{ page: 2, net: 20_000_000n, gross: 23_800_000n }]);
    expect(verifyInvoiceDoc(whole)).toEqual([]);

    // Копейки переноса — округление, а не ошибка: перенос у Hoyer считается от
    // точных величин, а мы складываем напечатанные строки (прод, 23.09: счёт
    // отклонялся целиком из-за 599,39 против 599,40). Допуск — евро.
    const rounded = clone(whole);
    rounded.carries[0].net += 900_000n;
    expect(verifyInvoiceDoc(rounded)).toEqual([]);

    // Потерянная страница — другое дело: это сотни евро, и шлагбаум держит.
    const broken = clone(whole);
    broken.carries[0].net += 100_000_000n;
    expect(verifyInvoiceDoc(broken).some((i) => i.level === 3 && i.code === "carryNet")).toBe(true);
  });

  it("смешанные ставки НДС: налог ждём по каждой ставке от своего нетто", () => {
    const mixed = docOf([blockOf("482682", [
      row(DIESEL_20),
      row({ product: "Maut", liters: 20_000_000n, price: 500_000n, vat: VAT7, net: 10_000_000n, gross: 10_700_000n }),
    ])]);
    expect(mixed.totals.vat).toBe(4_500_000n); // 3,80 + 0,70
    expect(verifyInvoiceDoc(mixed)).toEqual([]);
  });

  it("подытог напечатан заглавными, строки — нет: это не расхождение", () => {
    const d = docOf([blockOf("482682", [row(DIESEL_20)], { subName: (p) => p.toUpperCase() })]);
    expect(d.blocks[0].subtotals[0].productRaw).toBe("DIESEL");
    expect(verifyInvoiceDoc(d)).toEqual([]);
  });

  it("у продукта есть строки, а товарной группы нет", () => {
    const whole = docOf([blockOf("482682", [row(DIESEL_20), row(ADBLUE_10)])]);
    const lost = clone(whole);
    lost.groups = lost.groups.filter((g) => g.nameRaw !== "ADBLUE");
    const issues = verifyInvoiceDoc(lost);
    expect(issues.some((i) => i.level === 4 && i.code === "groupForProductMissing" && i.where === "ADBLUE")).toBe(true);
    expect(issues.some((i) => i.code === "groupsMissing")).toBe(false); // одна-то группа есть
  });

  it("нетто и брутто товарной группы сверяются со своими строками", () => {
    const whole = docOf([blockOf("482682", [row(DIESEL_20)])]);
    // Нетто группы сверяется с ДОПУСКОМ в два цента (Hoyer печатает его как
    // округление точной суммы, см. ниже), поэтому смещение должно выйти за
    // допуск — цент теперь законен. Сверку «сумма групп против итога
    // документа» цент по-прежнему ловит: она без допуска, обе её стороны
    // печатные.
    const centOnly = clone(whole);
    centOnly.groups[0].net += 10_000n;
    expect(verifyInvoiceDoc(centOnly).map((i) => i.code)).toContain("groupsNetTotal");

    const badNet = clone(whole);
    badNet.groups[0].net += 30_000n;
    const netCodes = verifyInvoiceDoc(badNet).map((i) => i.code);
    expect(netCodes).toContain("groupNet");
    expect(netCodes).toContain("groupsNetTotal");

    const badGross = clone(whole);
    badGross.groups[0].gross += 10_000n;
    const grossCodes = verifyInvoiceDoc(badGross).map((i) => i.code);
    expect(grossCodes).toContain("groupGross");
    expect(grossCodes).toContain("groupsGrossTotal");
  });

  it("печатные итоги сверяются между собой: нетто + налог = брутто", () => {
    const whole = docOf([blockOf("482682", [row(DIESEL_20)])]);
    const shifted = clone(whole);
    shifted.totals.net! += 20_000n; // два цента — в допуске пересчёта, но не в тождестве
    const issues = verifyInvoiceDoc(shifted);
    expect(issues.some((i) => i.level === 4 && i.code === "totalsIdentity")).toBe(true);
  });

  // ── Нетто группы: округление ТОЧНОЙ суммы ─────────────────────────────────
  // Измерено на настоящем счёте D926382: `Warengruppensummen` печатает по
  // DIESEL нетто 11 119,84, а сумма напечатанных построчных нетто — 11 119,82.
  // Оба числа верны: Hoyer считает нетто группы так же, как `Warenwert` —
  // округлением ТОЧНОЙ суммы «литры × цена». Самого счёта в репозитории нет, и
  // опора эту форму не выражает: в ней построчные суммы сходятся до цента.
  // Поэтому форма собрана минимально — четыре строки по 1,00 л × 1,0050 €/л:
  // точное произведение строки 1,005 €, его округление 1,01 €, а напечатано
  // 1,00 € (цент — допуск строки, оговорка Hoyer о kaufmännische Rundung).
  // Сумма построчных нетто 4,00 €, округление точной суммы 4,02 € — ровно тот
  // зазор в два цента, из-за которого правильный счёт отклонялся.
  const exactSumDoc = (groupNet = 4_020_000n): InvoiceDoc => {
    const rows = [1_200_000n, 1_200_000n, 1_190_000n, 1_190_000n].map((gross, i) =>
      row({ time: `1${i}:00`, liters: 1_000_000n, price: 1_005_000n, net: 1_000_000n, gross }),
    );
    return {
      invoiceNo: "D926382", partnerNo: "925131", invoiceDate: "2026-09-15",
      docPeriodFrom: "2026-09-03", docPeriodTo: "2026-09-03",
      blocks: [blockOf("482682", rows)], carries: [], unreadable: [],
      // Брутто группы — сумма НАПЕЧАТАННЫХ построчных брутто, до цента: на
      // настоящем счёте 13 232,61 равно ей точно, поэтому допуска брутто не даём.
      groups: [{ code: "3", nameRaw: "DIESEL", liters: 4_000_000n, net: groupNet, gross: 4_780_000n }],
      totals: { net: 4_020_000n, vat: 760_000n, gross: 4_780_000n },
      pages: 1,
    };
  };

  it("нетто группы — округление точной суммы, а не сумма округлённых строк", () => {
    const d = exactSumDoc();
    // Форма зафиксирована: между суммой построчных нетто и нетто группы два цента.
    expect(sumB(d.blocks[0].rows.map((r) => r.net))).toBe(4_000_000n);
    expect(d.groups[0].net).toBe(4_020_000n);
    expect(verifyInvoiceDoc(d)).toEqual([]);
  });

  it("нетто группы мимо округления точной суммы: два цента — допуск, три и четыре — отказ", () => {
    // Отклонение считается от ОЖИДАНИЯ (округления точной суммы, 4,02 €), а
    // не от суммы построчных: допуск тот же, что у итога документа.
    expect(verifyInvoiceDoc(exactSumDoc(4_040_000n)).some((i) => i.code === "groupNet")).toBe(false);
    expect(verifyInvoiceDoc(exactSumDoc(4_050_000n)).some((i) => i.code === "groupNet")).toBe(true);
    expect(verifyInvoiceDoc(exactSumDoc(4_060_000n)).some((i) => i.code === "groupNet")).toBe(true);
    expect(verifyInvoiceDoc(exactSumDoc(3_980_000n)).some((i) => i.code === "groupNet")).toBe(true);
  });

  it("брутто группы допуска не имеет: цент мимо суммы построчных — отказ", () => {
    const d = exactSumDoc();
    d.groups[0].gross += 10_000n;
    expect(verifyInvoiceDoc(d).some((i) => i.level === 4 && i.code === "groupGross")).toBe(true);
  });

  // ── Название продукта в строке ≠ название товарной группы ─────────────────
  // Счёт D944824 (16–30.09): строка печатает «HVO100 (DIN EN15940» и
  // «AdBlue(R)», а Warengruppensummen — «HVO 100» и «ADBLUE® - AUS32, lose».
  // Это один продукт: Hoyer обрезает название в таблице и пишет полное в группе.
  // Буквальное сравнение отклоняло правильный счёт («получено 0,00»).
  const renamedGroups = (names: Record<string, string>): InvoiceDoc => {
    const d = docOf([blockOf("482682", [
      row(DIESEL_20),
      row({ ...ADBLUE_10, product: "AdBlue(R)" }),
      row({ product: "HVO100 (DIN EN15940", liters: 10_000_000n, price: 2_000_000n, net: 20_000_000n, gross: 23_800_000n }),
    ])]);
    for (const g of d.groups) g.nameRaw = names[g.nameRaw] ?? g.nameRaw;
    return d;
  };
  const D944824_NAMES = { "ADBLUE(R)": "ADBLUE® - AUS32, lose", "HVO100 (DIN EN15940": "HVO 100" };

  it("строка и группа зовут продукт по-разному: обрезка и ® — тот же продукт", () => {
    expect(verifyInvoiceDoc(renamedGroups(D944824_NAMES))).toEqual([]);
  });

  it("переименованная группа по-прежнему сверяется со своими строками", () => {
    const d = renamedGroups(D944824_NAMES);
    d.groups.find((g) => g.nameRaw === "HVO 100")!.liters += 1_000_000n;
    expect(verifyInvoiceDoc(d).some((i) => i.code === "groupLiters" && i.where === "HVO 100")).toBe(true);
  });

  it("название группы непохоже вовсе: группу находят литры, деньги сверяются как обычно", () => {
    const d = renamedGroups({ "HVO100 (DIN EN15940": "Paraffinischer Kraftstoff" });
    expect(verifyInvoiceDoc(d)).toEqual([]);

    const badGross = renamedGroups({ "HVO100 (DIN EN15940": "Paraffinischer Kraftstoff" });
    badGross.groups.find((g) => g.nameRaw === "Paraffinischer Kraftstoff")!.gross += 10_000n;
    expect(verifyInvoiceDoc(badGross).some((i) => i.code === "groupGross")).toBe(true);
  });

  it("ни название, ни литры: продукт без группы — расхождение, а не догадка", () => {
    const d = renamedGroups({ "HVO100 (DIN EN15940": "Paraffinischer Kraftstoff" });
    d.blocks[0].rows.find((r) => r.productRaw.startsWith("HVO"))!.liters += 1_000_000n;
    const codes = verifyInvoiceDoc(d).map((i) => i.code);
    expect(codes).toContain("groupForProductMissing");
  });

  it("НДС: Hoyer считает его от напечатанного нетто, цент мимо пересчёта — не ошибка", () => {
    // D944824: «19,00% auf 12.379,34» = 2 352,07, а точная сумма строк 12 379,36
    // даёт 2 352,08. Нетто документа и так держится с допуском два цента, налог
    // от него — с допуском цент; брутто и тождество нетто + налог = брутто точные.
    const whole = docOf([blockOf("482682", [row(DIESEL_20)])]);
    const cent = clone(whole);
    cent.totals.vat! -= 10_000n;
    cent.totals.net! += 10_000n; // тождество с брутто остаётся целым
    expect(verifyInvoiceDoc(cent).some((i) => i.level === 5)).toBe(false);

    const twoCents = clone(whole);
    twoCents.totals.vat! -= 20_000n;
    twoCents.totals.net! += 20_000n;
    expect(verifyInvoiceDoc(twoCents).some((i) => i.level === 5 && i.code === "vat")).toBe(true);
  });

  it("у сбора своя арифметика: нетто, своя ставка, брутто", () => {
    const fee: InvoiceFee = {
      page: 1, card: "482682", labelRaw: "Servicegebühr",
      net: 2_000_000n, gross: 2_380_000n, vatRate: VAT19,
    };
    const whole = docOf([blockOf("482682", [row(DIESEL_20)], { fees: [fee] })]);
    expect(verifyInvoiceDoc(whole)).toEqual([]);

    const broken = clone(whole);
    broken.blocks[0].fees[0].gross += 20_000n;
    const issues = verifyInvoiceDoc(broken);
    expect(issues.some((i) => i.level === 1 && i.code === "feeGross" && i.where.includes("Servicegebühr"))).toBe(true);
  });
});
