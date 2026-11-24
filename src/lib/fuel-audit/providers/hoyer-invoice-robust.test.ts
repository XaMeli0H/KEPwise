// src/lib/fuel-audit/providers/hoyer-invoice-robust.test.ts — счёт «на излом».
//
// Шлагбаум обязан держать ДВА обещания сразу (решение владельца 05.10):
//   1. Hoyer меняет оформление — счёт грузится. Каждый месяц приходил с новой
//      мелочью (копейка переноса, округление группы, другое название продукта,
//      цент НДС), и строгий шлагбаум отклонял правильный счёт целиком.
//   2. Данные потеряны или прочитаны неверно — счёт отклоняется. Ослабление
//      пункта 1 не должно пропускать потерю строки, страницы или карты.
//
// Поэтому тест не перечисляет случаи руками, а ПОРТИТ документ: и опору, и все
// настоящие счета из «~/KEPwise-private/Счета Hoyer/» (вне проекта — в CI их нет, тогда
// проверяется только опора). Порча «как Hoyer» — по всему документу сразу;
// порча «как потеря» — для КАЖДОЙ строки счёта по очереди.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { INVOICE_FIXTURE } from "./__fixtures__/path";
import { REAL_HOYER_INVOICES_DIR } from "./__fixtures__/private-dir";
import { buildInvoiceDoc, type InvoiceDoc } from "./hoyer-invoice-doc";
import { readInvoiceTextPages } from "./hoyer-invoice-text";
import { ROW_CENT_TOLERANCE, verifyInvoiceDoc } from "./hoyer-invoice-verify";
import { mulMicro, toCents } from "../money";

const DIR = REAL_HOYER_INVOICES_DIR;
const real = existsSync(DIR) ? readdirSync(DIR).filter((f) => f.toLowerCase().endsWith(".pdf")) : [];
const sources: { name: string; path: string }[] = [
  { name: "опора", path: INVOICE_FIXTURE },
  ...real.map((f) => ({ name: f, path: join(DIR, f) })),
];

const load = async (path: string): Promise<InvoiceDoc> => buildInvoiceDoc(await readInvoiceTextPages(readFileSync(path)));
const clone = (d: InvoiceDoc): InvoiceDoc => structuredClone(d);
const blocking = (d: InvoiceDoc) => verifyInvoiceDoc(d).filter((i) => i.blocking);
const CENT = 10_000n;
const EURO = 1_000_000n;

/** Все строки документа с адресом: блок и номер строки в нём. */
/**
 * Порча «для каждой строки» гоняет шлагбаум сотни раз: счёт на 262 строки (07.10) идёт до 4,4 с,
 * и под нагрузкой полного прогона упирался в лимит vitest 5 с — падал без единой ошибки
 * в логике. Лимит как у теста настоящих счетов.
 */
const PER_ROW_TIMEOUT = 30_000;

const rowsOf = (d: InvoiceDoc) => d.blocks.flatMap((b, bi) => b.rows.map((_, ri) => ({ bi, ri })));

describe.each(sources)("счёт на излом: $name", ({ path }) => {
  it("целый счёт грузится без единого отказа", async () => {
    expect(blocking(await load(path))).toEqual([]);
  });

  // ── 1. Hoyer меняет оформление — счёт ГРУЗИТСЯ ───────────────────────────────
  const variations: [string, (d: InvoiceDoc) => void][] = [
    ["товарные группы названы иначе, чем строки", (d) => {
      d.groups.forEach((g, i) => { g.nameRaw = `Warengruppe Nr. ${i + 1} (neu)`; });
    }],
    ["раздела товарных групп нет вовсе", (d) => { d.groups = []; }],
    ["литры группы не сошлись с нашими", (d) => { d.groups.forEach((g) => { g.liters += EURO; }); }],
    ["НДС посчитан иначе (евро мимо)", (d) => { d.totals.vat! += EURO; }],
    ["НДС не напечатан", (d) => { d.totals.vat = null; }],
    ["нетто документа округлено иначе (50 центов)", (d) => { d.totals.net! += 50n * CENT; }],
    ["тождество нетто + НДС = брутто не сошлось", (d) => { if (d.totals.vat !== null) d.totals.vat -= 7n * CENT; }],
    ["переносов страниц нет", (d) => { d.carries = []; }],
    ["перенос округлён иначе (3 евро)", (d) => { d.carries.forEach((c) => { c.net += 3n * EURO; c.gross += 3n * EURO; }); }],
    ["подытогов по продуктам нет", (d) => { d.blocks.forEach((b) => { b.subtotals = []; }); }],
    ["подытог назван иначе, чем строки", (d) => {
      d.blocks.forEach((b) => b.subtotals.forEach((st) => { st.productRaw = `${st.productRaw} (DIN EN 590)`; }));
    }],
    ["итог карты округлён иначе (цент)", (d) => { d.blocks.forEach((b) => { if (b.cardTotal) b.cardTotal.gross += CENT; }); }],
    ["брутто документа округлено иначе (цент)", (d) => { d.totals.gross! += CENT; }],
    ["строка группы не прочиталась", (d) => {
      d.unreadable.push({ page: d.pages, kind: "group", where: "Warengruppe 99", raw: "99 Neu ? ?" });
    }],
    ["строка подытога и строка переноса не прочитались", (d) => {
      d.unreadable.push({ page: 1, kind: "subtotal", where: "стр. 1", raw: "Zw.-Summe ?" });
      d.unreadable.push({ page: 2, kind: "carry", where: "стр. 2", raw: "Übertrag ?" });
    }],
  ];
  it.each(variations)("Hoyer: %s — счёт грузится", async (_, mutate) => {
    const d = clone(await load(path));
    mutate(d);
    expect(blocking(d)).toEqual([]);
  });

  it("Hoyer: всё перечисленное сразу — счёт всё равно грузится", async () => {
    const d = clone(await load(path));
    for (const [, mutate] of variations) mutate(d);
    expect(blocking(d)).toEqual([]);
  });

  // ── 2. Данные потеряны или прочитаны неверно — счёт ОТКЛОНЯЕТСЯ ─────────────
  // Каждая порча — для каждой строки счёта: ни одна строка не может пропасть
  // молча, где бы она ни стояла (первая, последняя, на разрыве страницы).
  it("пропала любая строка — отказ", async () => {
    const base = await load(path);
    for (const { bi, ri } of rowsOf(base)) {
      const d = clone(base);
      d.blocks[bi].rows.splice(ri, 1);
      expect(blocking(d).length, `блок ${bi}, строка ${ri}`).toBeGreaterThan(0);
    }
  }, PER_ROW_TIMEOUT);

  it("литры любой строки прочитаны с ошибкой — отказ", async () => {
    const base = await load(path);
    for (const { bi, ri } of rowsOf(base)) {
      for (const delta of [EURO, -EURO / 10n, 9n * EURO]) {
        const d = clone(base);
        d.blocks[bi].rows[ri].liters += delta;
        expect(blocking(d).length, `блок ${bi}, строка ${ri}, Δ ${delta}`).toBeGreaterThan(0);
      }
    }
  }, PER_ROW_TIMEOUT);

  it("цена, нетто или брутто любой строки прочитаны с ошибкой — отказ", async () => {
    const base = await load(path);
    for (const { bi, ri } of rowsOf(base)) {
      const mutations: [string, (d: InvoiceDoc) => void][] = [
        ["цена", (d) => { d.blocks[bi].rows[ri].netPrice += 1_000n; }], // 0,0010 €/л
        ["нетто +2 цента", (d) => { d.blocks[bi].rows[ri].net += 2n * CENT; }],
        ["брутто −3 цента", (d) => { d.blocks[bi].rows[ri].gross -= 3n * CENT; }],
        ["ставка НДС", (d) => { d.blocks[bi].rows[ri].vatRate = 7_000_000n; }],
      ];
      for (const [what, mutate] of mutations) {
        const d = clone(base);
        // Цена +0,001 €/л, которая не сдвигает нетто строки больше чем на допуск, — не
        // ошибка чтения, которую можно заметить. Такую порчу пропускаем, остальные обязаны.
        // Считаем сам сдвиг, а не порог по литрам: у AdBlue по 0,78 €/л в счёте 07.10
        // 12,51 л дают тот же цент, что и без порчи (9,7454 → 9,7578, оба ≈ 9,75 ± 0,01).
        if (what === "цена") {
          const r = d.blocks[bi].rows[ri];
          const shifted = toCents(mulMicro(r.liters, r.netPrice + 1_000n));
          if ((shifted > r.net ? shifted - r.net : r.net - shifted) <= ROW_CENT_TOLERANCE) continue;
        }
        // То же со ставкой на копеечной строке: в D944824 есть 0,04 л за 0,08 € —
        // брутто 0,09 € и при 19 %, и при 7 %, подмену не видно ни в одном числе.
        if (what === "ставка НДС" && d.blocks[bi].rows[ri].net < 20n * CENT) continue;
        mutate(d);
        expect(blocking(d).length, `блок ${bi}, строка ${ri}: ${what}`).toBeGreaterThan(0);
      }
    }
  }, PER_ROW_TIMEOUT);

  it("строка уехала к соседней карте — отказ (иначе заправка у чужой машины)", async () => {
    const base = await load(path);
    if (base.blocks.length < 2) return;
    for (const { bi, ri } of rowsOf(base)) {
      const d = clone(base);
      const to = (bi + 1) % d.blocks.length;
      const [moved] = d.blocks[bi].rows.splice(ri, 1);
      d.blocks[to].rows.push({ ...moved, card: d.blocks[to].card });
      expect(blocking(d).length, `блок ${bi}, строка ${ri} → блок ${to}`).toBeGreaterThan(0);
    }
  }, PER_ROW_TIMEOUT);

  it("пропала карта целиком (со своим итогом) — отказ", async () => {
    const base = await load(path);
    for (let bi = 0; bi < base.blocks.length; bi++) {
      const d = clone(base);
      d.blocks.splice(bi, 1);
      expect(blocking(d).length, `блок ${bi}`).toBeGreaterThan(0);
    }
  });

  it("пропала страница целиком — отказ", async () => {
    const base = await load(path);
    for (let page = 1; page <= base.pages; page++) {
      const d = clone(base);
      let removed = 0;
      for (const b of d.blocks) {
        removed += b.rows.filter((r) => r.page === page).length;
        b.rows = b.rows.filter((r) => r.page !== page);
      }
      if (removed === 0) continue; // страница итогов, строк заправок на ней нет
      expect(blocking(d).length, `стр. ${page}`).toBeGreaterThan(0);
    }
  });

  it("строка узнана по дате, но не прочиталась — отказ", async () => {
    const d = clone(await load(path));
    d.unreadable.push({ page: 1, kind: "row", where: "482682 · 2026-09-03 10:00", raw: "03.09.26 10:00 ?" });
    expect(blocking(d).map((i) => i.code)).toContain("rowUnreadable");
  });

  it("литры строки не прочитались, и она стала «сбором» — отказ (расход машины пропал бы)", async () => {
    const base = await load(path);
    for (const { bi, ri } of rowsOf(base)) {
      const d = clone(base);
      const [r] = d.blocks[bi].rows.splice(ri, 1);
      d.blocks[bi].fees.push({ page: r.page, card: r.card, labelRaw: r.stationRaw, net: r.net, gross: r.gross, vatRate: r.vatRate });
      expect(blocking(d).map((i) => i.code), `блок ${bi}, строка ${ri}`).toContain("cardLiters");
    }
  });

  it("строки «Summe Karte» не нашлось — отказ: принадлежность заправок картам не сверить", async () => {
    const d = clone(await load(path));
    d.blocks[0].cardTotal = null;
    expect(blocking(d).map((i) => i.code)).toContain("cardTotalMissing");
  });

  it("нетто документа прочитано неверно или не нашлось — отказ: оно хранится и ведёт сверку", async () => {
    const wrong = clone(await load(path));
    wrong.totals.net! += 2n * EURO;
    expect(blocking(wrong).map((i) => i.code)).toContain("totalNet");
    const missing = clone(await load(path));
    missing.totals.net = null;
    expect(blocking(missing).map((i) => i.code)).toContain("totalNetMissing");
  });

  it("брутто документа не нашлось — отказ: полноту строк сверить не с чем", async () => {
    const d = clone(await load(path));
    d.totals.gross = null;
    expect(blocking(d).map((i) => i.code)).toContain("totalGrossMissing");
  });
});
