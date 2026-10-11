// Закупки мастерской — ЧИСТАЯ логика над журналом склада (252). Без I/O.
//
// Закупка — приход без ремонта, который не отмечен как остаток/корректировка и не отменён.
// Отдельной таблицы нет: что считать закупкой, решает это правило, и оно одно на экран
// «Закупки», карточку позиции и сводку по поставщикам.
import type { WorkshopMovementKind } from "@/types/database";

export type FlowMove = {
  id: string;
  item_id: string;
  kind: WorkshopMovementKind;
  quantity: number;
  unit_price: number | null;
  occurred_on: string;
  created_at: string;
  repair_part_id: string | null;
  supplier: string;
  is_adjustment: boolean;
  reverses_id: string | null;
};

/** Приходы, отменённые сторно («Это ошибка»): id прихода → сторно-списание. */
export function reversals<T extends { id: string; reverses_id: string | null }>(moves: T[]): Map<string, T> {
  const map = new Map<string, T>();
  for (const m of moves) if (m.reverses_id) map.set(m.reverses_id, m);
  return map;
}

/** Приход без ремонта (закупка или остаток/корректировка) — то, что можно отменить как ошибку. */
export const isFreeReceipt = (m: Pick<FlowMove, "kind" | "repair_part_id">) => m.kind === "in" && !m.repair_part_id;

/** Закупка: приход без ремонта, не корректировка. Отменённые отсеивает вызывающий (`reversals`). */
export const isPurchase = (m: Pick<FlowMove, "kind" | "repair_part_id" | "is_adjustment">) =>
  isFreeReceipt(m) && !m.is_adjustment;

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Сумма строки; цена не указана — null (в итог не входит, считается отдельно). */
export function lineTotal(m: Pick<FlowMove, "quantity" | "unit_price">): number | null {
  return m.unit_price == null ? null : round2(m.quantity * m.unit_price);
}

export type PriceDelta = { abs: number; pct: number | null };

/**
 * Изменение цены к ПРЕДЫДУЩЕЙ закупке той же позиции с ценой. «Предыдущая» — по дате закупки,
 * затем по времени записи (как правило «последней цены»), а не по порядку ввода: закупка,
 * внесённая задним числом, сравнивается с той, что была перед ней по календарю. Отменённые
 * закупки в сравнение не входят. Разница меньше цента — изменения нет (null). Процент не
 * считается от нуля.
 */
export function priceDeltas(purchases: FlowMove[]): Map<string, PriceDelta> {
  const byItem = new Map<string, FlowMove[]>();
  for (const p of purchases) {
    if (p.unit_price == null) continue;
    const list = byItem.get(p.item_id);
    if (list) list.push(p);
    else byItem.set(p.item_id, [p]);
  }
  const out = new Map<string, PriceDelta>();
  for (const list of byItem.values()) {
    list.sort((a, b) => a.occurred_on.localeCompare(b.occurred_on) || a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id));
    for (let i = 1; i < list.length; i += 1) {
      const prev = list[i - 1].unit_price as number;
      const abs = round2((list[i].unit_price as number) - prev);
      if (abs === 0) continue;
      out.set(list[i].id, { abs, pct: prev > 0 ? Math.round((abs / prev) * 1000) / 10 : null });
    }
  }
  return out;
}

/**
 * Ключ поставщика для группировки: «ATU», «A.T.U.» и «atu » — один поставщик. Регистр,
 * пробелы и знаки препинания не различаются; буквы и цифры любого алфавита остаются.
 */
export function supplierKey(name: string): string {
  return name.toLocaleLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
}

export type SupplierSummary = { key: string; name: string; count: number; total: number; unpriced: number };

/**
 * Сводка по поставщикам: число закупок и сумма, по убыванию суммы; «не указан» (key = "") —
 * последним. Имя — самое частое написание (при равенстве — более свежее).
 */
type SupplierSource = Pick<FlowMove, "supplier" | "occurred_on" | "quantity" | "unit_price">;

export function supplierSummary(purchases: SupplierSource[]): SupplierSummary[] {
  type Acc = SupplierSummary & { spellings: Map<string, { n: number; last: string }> };
  const map = new Map<string, Acc>();
  for (const p of purchases) {
    const key = supplierKey(p.supplier);
    let acc = map.get(key);
    if (!acc) {
      acc = { key, name: "", count: 0, total: 0, unpriced: 0, spellings: new Map() };
      map.set(key, acc);
    }
    acc.count += 1;
    const sum = lineTotal(p);
    if (sum == null) acc.unpriced += 1;
    else acc.total = round2(acc.total + sum);
    const spelling = p.supplier.trim();
    const s = acc.spellings.get(spelling) ?? { n: 0, last: "" };
    s.n += 1;
    if (p.occurred_on > s.last) s.last = p.occurred_on;
    acc.spellings.set(spelling, s);
  }
  return [...map.values()]
    .map(({ spellings, ...rest }) => ({
      ...rest,
      name: [...spellings.entries()].sort((a, b) => b[1].n - a[1].n || b[1].last.localeCompare(a[1].last))[0]?.[0] ?? "",
    }))
    .sort((a, b) => Number(a.key === "") - Number(b.key === "") || b.total - a.total || b.count - a.count);
}

/** Подсказки поставщика: по одному написанию на поставщика, частые сверху; пустого нет. */
export function supplierSuggestions(purchases: SupplierSource[], limit = 8): string[] {
  return supplierSummary(purchases)
    .filter((s) => s.key !== "")
    .sort((a, b) => b.count - a.count)
    .slice(0, limit)
    .map((s) => s.name);
}

/** Итог набора закупок: сумма по строкам с ценой и число строк без цены. */
export function purchaseTotals(purchases: FlowMove[]): { count: number; total: number; unpriced: number } {
  let total = 0;
  let unpriced = 0;
  for (const p of purchases) {
    const sum = lineTotal(p);
    if (sum == null) unpriced += 1;
    else total += sum;
  }
  return { count: purchases.length, total: round2(total), unpriced };
}

/** Средняя цена закупки, взвешенная по количеству (только закупки с ценой); нет таких — null. */
export function averagePrice(purchases: FlowMove[]): number | null {
  let qty = 0;
  let sum = 0;
  for (const p of purchases) {
    if (p.unit_price == null) continue;
    qty += p.quantity;
    sum += p.quantity * p.unit_price;
  }
  return qty > 0 ? round2(sum / qty) : null;
}

export type ItemFlow = {
  /** Закуплено (без отменённых). */
  purchased: number;
  /** Приходы «остаток / корректировка» (без отменённых). */
  adjusted: number;
  /** Ушло в ремонты НЕТТО: расход в ремонт минус возвраты из ремонта. */
  toRepairs: number;
  /** Списано без ремонта (сторно сюда не входит — оно гасит свой приход). */
  writtenOff: number;
  /** purchased + adjusted − toRepairs − writtenOff: тождественно остатку по журналу. */
  balance: number;
};

/**
 * Куда ушла позиция. Инвариант: `balance` равен остатку `stockBalance` по тем же движениям —
 * отменённый приход и его сторно выпадают парой (приход − расход = 0).
 */
export function itemFlow(moves: FlowMove[]): ItemFlow {
  const reversed = reversals(moves);
  let purchased = 0;
  let adjusted = 0;
  let toRepairs = 0;
  let writtenOff = 0;
  for (const m of moves) {
    if (m.repair_part_id) toRepairs += m.kind === "out" ? m.quantity : -m.quantity;
    else if (m.kind === "in") {
      if (reversed.has(m.id)) continue;
      if (m.is_adjustment) adjusted += m.quantity;
      else purchased += m.quantity;
    } else if (!m.reverses_id) writtenOff += m.quantity;
  }
  const r = (n: number) => {
    const x = round2(n);
    return x === 0 ? 0 : x;
  };
  return {
    purchased: r(purchased),
    adjusted: r(adjusted),
    toRepairs: r(toRepairs),
    writtenOff: r(writtenOff),
    balance: r(purchased + adjusted - toRepairs - writtenOff),
  };
}
