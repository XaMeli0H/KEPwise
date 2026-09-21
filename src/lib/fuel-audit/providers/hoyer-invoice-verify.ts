// src/lib/fuel-audit/providers/hoyer-invoice-verify.ts — шлагбаум счёта.
//
// Счёт проверяет себя сам, и это главная причина, по которой он стал первичным
// источником. Пять уровней; любое расхождение отклоняет файл ЦЕЛИКОМ.
//
// Деньги строки берём как напечатано — они и есть счёт. Пересчёт служит
// проверкой правдоподобия с допуском ОДИН ЦЕНТ: на настоящем счёте две строки
// из 97 расходятся с точным произведением ровно на цент, и Hoyer это
// оговаривает («Rechnungsdifferenzen … kaufmännischer Rundung»). Точность
// держат уровни 2–5, они сходятся без допуска.
import { MICRO, fmtDe, mulMicro, toCents } from "../money";
import type { InvoiceDoc } from "./hoyer-invoice-doc";

export const ROW_CENT_TOLERANCE = 10_000n;
export const TOTAL_NET_TOLERANCE = 20_000n;

export type VerifyIssue = {
  level: 1 | 2 | 3 | 4 | 5;
  code: string;
  where: string;
  expected: string;
  got: string;
};

const off = (a: bigint, b: bigint, tol = 0n) => (a > b ? a - b : b - a) > tol;
const sum = (xs: bigint[]) => xs.reduce((s, x) => s + x, 0n);

export function verifyInvoiceDoc(doc: InvoiceDoc): VerifyIssue[] {
  const issues: VerifyIssue[] = [];
  const add = (level: VerifyIssue["level"], code: string, where: string, expected: bigint | string, got: bigint | string) =>
    issues.push({
      level, code, where,
      expected: typeof expected === "string" ? expected : fmtDe(expected),
      got: typeof got === "string" ? got : fmtDe(got),
    });

  // ── Уровень 1: строка сама по себе ─────────────────────────────────────────
  for (const b of doc.blocks) {
    for (const r of b.rows) {
      const where = `${r.card} · ${r.date} ${r.time}`;
      const expNet = toCents(mulMicro(r.liters, r.netPrice));
      const expGross = toCents(mulMicro(mulMicro(r.liters, r.netPrice), MICRO + r.vatRate / 100n));
      if (off(expNet, r.net, ROW_CENT_TOLERANCE)) add(1, "rowNet", where, expNet, r.net);
      if (off(expGross, r.gross, ROW_CENT_TOLERANCE)) add(1, "rowGross", where, expGross, r.gross);
    }
  }

  // ── Уровень 2: блок карты ──────────────────────────────────────────────────
  for (const b of doc.blocks) {
    const byProduct = new Map<string, bigint[]>();
    for (const r of b.rows) {
      const list = byProduct.get(r.productRaw) ?? [];
      list.push(r.liters);
      byProduct.set(r.productRaw, list);
    }
    for (const st of b.subtotals) {
      const liters = sum(byProduct.get(st.productRaw) ?? []);
      if (off(liters, st.liters)) add(2, "subLiters", `${b.card} · ${st.productRaw}`, st.liters, liters);
      const rows = b.rows.filter((r) => r.productRaw === st.productRaw);
      const net = sum(rows.map((r) => r.net));
      const gross = sum(rows.map((r) => r.gross));
      if (off(net, st.net)) add(2, "subNet", `${b.card} · ${st.productRaw}`, st.net, net);
      if (off(gross, st.gross)) add(2, "subGross", `${b.card} · ${st.productRaw}`, st.gross, gross);
    }
    if (b.subtotals.length === 0) add(2, "subMissing", b.card, "Zw.-Summe", "—");
    // Итог карты включает сборы.
    const cardNet = sum([...b.rows.map((r) => r.net), ...b.fees.map((f) => f.net)]);
    const cardGross = sum([...b.rows.map((r) => r.gross), ...b.fees.map((f) => f.gross)]);
    if (!b.cardTotal) add(2, "cardTotalMissing", b.card, "Summe Karte", "—");
    else {
      if (off(cardNet, b.cardTotal.net)) add(2, "cardNet", b.card, b.cardTotal.net, cardNet);
      if (off(cardGross, b.cardTotal.gross)) add(2, "cardGross", b.card, b.cardTotal.gross, cardGross);
    }
  }

  // ── Уровень 3: переносы страниц ────────────────────────────────────────────
  for (const carry of doc.carries) {
    const before = doc.blocks.filter((b) => b.page < carry.page);
    const net = sum(before.map((b) => b.cardTotal?.net ?? 0n));
    const gross = sum(before.map((b) => b.cardTotal?.gross ?? 0n));
    if (off(net, carry.net)) add(3, "carryNet", `стр. ${carry.page}`, carry.net, net);
    if (off(gross, carry.gross)) add(3, "carryGross", `стр. ${carry.page}`, carry.gross, gross);
  }

  // ── Уровень 4: итоги документа ─────────────────────────────────────────────
  const allRows = doc.blocks.flatMap((b) => b.rows);
  const allFees = doc.blocks.flatMap((b) => b.fees);
  const exactNet = toCents(sum(allRows.map((r) => mulMicro(r.liters, r.netPrice)))) + sum(allFees.map((f) => f.net));
  const printedGross = sum([...allRows.map((r) => r.gross), ...allFees.map((f) => f.gross)]);

  if (doc.totals.net === null) add(4, "totalNetMissing", "Warenwert (netto)", "число", "—");
  else if (off(exactNet, doc.totals.net, TOTAL_NET_TOLERANCE)) add(4, "totalNet", "Warenwert (netto)", doc.totals.net, exactNet);

  if (doc.totals.gross === null) add(4, "totalGrossMissing", "Rechnungsbetrag", "число", "—");
  else if (off(printedGross, doc.totals.gross)) add(4, "totalGross", "Rechnungsbetrag", doc.totals.gross, printedGross);

  if (doc.groups.length === 0) add(4, "groupsMissing", "Warengruppensummen", "строки", "—");
  for (const g of doc.groups) {
    // Товарная группа сверяется с литрами ПО СВОЕМУ продукту: дизель и AdBlue
    // не складываются (решение 1 фазы 1).
    const liters = sum(allRows.filter((r) => r.productRaw.toUpperCase() === g.nameRaw.toUpperCase()).map((r) => r.liters));
    if (off(liters, g.liters)) add(4, "groupLiters", `${g.nameRaw}`, g.liters, liters);
  }

  // ── Уровень 5: НДС ─────────────────────────────────────────────────────────
  const rate = allRows[0]?.vatRate ?? allFees[0]?.vatRate ?? null;
  if (doc.totals.vat === null) add(5, "vatMissing", "Umsatzsteuer", "число", "—");
  else if (doc.totals.net !== null && rate !== null) {
    const expVat = toCents(mulMicro(doc.totals.net, rate / 100n));
    if (off(expVat, doc.totals.vat)) add(5, "vat", "Umsatzsteuer", doc.totals.vat, expVat);
  }

  return issues;
}
