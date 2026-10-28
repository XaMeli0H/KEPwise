// Партии склада (279) — ЧИСТАЯ логика. Без I/O.
//
// Партия = приход без ремонта (`isFreeReceipt`); разбор «из какой партии сколько ушло» база
// хранит в `workshop_lot_takes` (пишет только она). Здесь — то, что нужно экранам: остаток
// каждой партии, стоимость склада по партиям (а не «остаток × последняя цена»), состав
// списания для подписи «3 × 2,50 € + 2 × 3,00 €» и цена строки ремонта из этого состава —
// то же правило, что у `workshop_part_reprice` в базе (спек §2.4/§2.10).
import { cents } from "@/lib/maintenance/calc";

export type LotTake = {
  id: string;
  lot_id: string;
  movement_id: string;
  quantity: number;
  /** take — из партии ушло; return — в партию вернулось (возврат из ремонта, перенос при правке). */
  direction: "take" | "return";
};

/** Приход без ремонта. Отменённые (есть сторно) не отсеиваются: у них остаток 0 и так. */
export type LotSource = {
  id: string;
  quantity: number;
  unit_price: number | null;
  occurred_on: string;
  created_at: string;
  supplier: string;
  is_adjustment: boolean;
};

export type LotBalance = LotSource & {
  /** Σ take − Σ return по партии. */
  taken: number;
  /** quantity − taken; у отменённой партии 0. */
  remaining: number;
};

const qty = (n: number) => Math.round(n * 100) / 100;

/** Порядок FIFO: по дате прихода, затем по времени записи, затем по id (как «последняя цена» 252). */
const fifo = <T extends Pick<LotSource, "occurred_on" | "created_at" | "id">>(a: T, b: T) =>
  a.occurred_on.localeCompare(b.occurred_on) || a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id);

export function lotBalances(lots: LotSource[], takes: LotTake[]): LotBalance[] {
  const taken = new Map<string, number>();
  for (const t of takes) {
    taken.set(t.lot_id, (taken.get(t.lot_id) ?? 0) + (t.direction === "take" ? t.quantity : -t.quantity));
  }
  return [...lots]
    .sort(fifo)
    .map((l) => {
      const tk = qty(taken.get(l.id) ?? 0);
      return { ...l, taken: tk, remaining: qty(l.quantity - tk) };
    });
}

/** Партии с остатком, та, что уйдёт первой, — первая. */
export function liveLots(balances: LotBalance[]): LotBalance[] {
  return balances.filter((b) => b.remaining > 0);
}

/** Стоимость склада по партиям: Σ остаток × цена партии (только с ценой и остатком > 0). */
export function stockValueFromLots(balances: LotBalance[]): number {
  return cents(balances.reduce((s, b) => (b.unit_price != null && b.remaining > 0 ? s + b.remaining * b.unit_price : s), 0));
}

/** Остаток в партиях без цены — он в стоимость не входит, и экран говорит сколько его. */
export function unpricedRemaining(balances: LotBalance[]): number {
  return qty(balances.reduce((s, b) => (b.unit_price == null && b.remaining > 0 ? s + b.remaining : s), 0));
}

/**
 * Списано без партии (остаток был в минусе): Σ остатков партий − остаток по журналу.
 * Инвариант базы (§2.10): > 0 только при остатке < 0 — приход сначала гасит непокрытое.
 */
export function uncoveredQty(balances: LotBalance[], balance: number): number {
  const sum = balances.reduce((s, b) => s + Math.max(0, b.remaining), 0);
  return Math.max(0, qty(sum - balance));
}

/** FIFO-разбор количества по партиям (вход уже в порядке FIFO); пустые пропускаются. */
export function allocateFifo(
  lots: { id: string; remaining: number; unit_price: number | null }[],
  quantity: number,
): { takes: { lotId: string; quantity: number; unitPrice: number | null }[]; uncovered: number } {
  const takes: { lotId: string; quantity: number; unitPrice: number | null }[] = [];
  let left = qty(quantity);
  for (const l of lots) {
    if (left <= 0) break;
    if (l.remaining <= 0) continue;
    const q = qty(Math.min(l.remaining, left));
    takes.push({ lotId: l.id, quantity: q, unitPrice: l.unit_price });
    left = qty(left - q);
  }
  return { takes, uncovered: left };
}

/** Нетто (take − return) по партии для движений одной строки ремонта; нули выкинуты. */
export function netTakesByLot(takes: LotTake[], movementIds: string[]): Map<string, number> {
  const ids = new Set(movementIds);
  const net = new Map<string, number>();
  for (const t of takes) {
    if (!ids.has(t.movement_id)) continue;
    net.set(t.lot_id, qty((net.get(t.lot_id) ?? 0) + (t.direction === "take" ? t.quantity : -t.quantity)));
  }
  for (const [k, v] of net) if (v === 0) net.delete(k);
  return net;
}

export type TakeSegment = {
  /** null — «без партии»: остаток не сходился. */
  lotId: string | null;
  quantity: number;
  unitPrice: number | null;
  occurredOn: string | null;
  supplier: string | null;
  /** Партия — начальный остаток / корректировка, не закупка. */
  isAdjustment: boolean;
};

/** Состав расхода по партиям (в порядке FIFO партий) плюс хвост «без партии», если он есть. */
export function takeSegments(
  movement: { id: string; quantity: number },
  takes: LotTake[],
  lots: Map<string, LotSource>,
): TakeSegment[] {
  // Нетто по партии: после правки закупки у расхода есть take на старую, return на старую и
  // take на новую — в составе остаётся только новая.
  const byLot = netTakesByLot(takes, [movement.id]);
  const segments: TakeSegment[] = [...byLot]
    .map(([lotId, quantity]) => ({ lotId, quantity, lot: lots.get(lotId) }))
    .sort((a, b) => (a.lot && b.lot ? fifo(a.lot, b.lot) : a.lotId.localeCompare(b.lotId)))
    .map(({ lotId, quantity, lot }) => ({
      lotId,
      quantity,
      unitPrice: lot?.unit_price ?? null,
      occurredOn: lot?.occurred_on ?? null,
      supplier: lot?.supplier ?? null,
      isAdjustment: lot?.is_adjustment ?? false,
    }));
  const covered = segments.reduce((s, x) => s + x.quantity, 0);
  const tail = qty(movement.quantity - covered);
  if (tail > 0) segments.push({ lotId: null, quantity: tail, unitPrice: null, occurredOn: null, supplier: null, isAdjustment: false });
  return segments;
}

/**
 * Цена строки ремонта из состава: известна, только когда всё количество покрыто партиями с
 * ценой; сумма — точная по партиям, цена за единицу — округлённая (показ).
 */
export function linePrice(segments: TakeSegment[], quantity: number): { unitPrice: number; lineTotal: number; priceKnown: boolean } {
  const covered = qty(segments.reduce((s, x) => s + x.quantity, 0));
  const known = quantity > 0 && covered === qty(quantity) && segments.every((s) => s.lotId !== null && s.unitPrice != null);
  if (!known) return { unitPrice: 0, lineTotal: 0, priceKnown: false };
  const lineTotal = cents(segments.reduce((s, x) => s + x.quantity * (x.unitPrice as number), 0));
  return { unitPrice: cents(lineTotal / quantity), lineTotal, priceKnown: true };
}

/** «осталось X из Y» / «ушло всё» у закупки. */
export function lotUsage(b: Pick<LotBalance, "quantity" | "remaining">): "untouched" | "partial" | "exhausted" {
  if (b.remaining <= 0) return "exhausted";
  return b.remaining >= b.quantity ? "untouched" : "partial";
}

/**
 * Что уже списано из партии: нетто партии (Σ take − Σ return по ВСЕМ движениям — возврат из
 * ремонта пишется на возвратный приход, не на расход) и ремонты. `partByMovement` — только
 * живые запчасти: возвращённую (`removed_at`) вызывающий не передаёт — база её не отвязывает.
 */
export function lotTakenSummary(
  lotId: string,
  takes: LotTake[],
  partByMovement: Map<string, { repairId: string; vehicleLabel: string | null; occurredOn: string }>,
): { quantity: number; repairs: { repairId: string; vehicleLabel: string | null; occurredOn: string }[] } {
  let quantity = 0;
  const byMovement = new Map<string, number>();
  for (const t of takes) {
    if (t.lot_id !== lotId) continue;
    const signed = t.direction === "take" ? t.quantity : -t.quantity;
    quantity = qty(quantity + signed);
    byMovement.set(t.movement_id, qty((byMovement.get(t.movement_id) ?? 0) + signed));
  }
  if (quantity <= 0) return { quantity: 0, repairs: [] };
  const repairs: { repairId: string; vehicleLabel: string | null; occurredOn: string }[] = [];
  const seen = new Set<string>();
  for (const [movementId, q] of byMovement) {
    if (q <= 0) continue;
    const part = partByMovement.get(movementId);
    if (part && !seen.has(part.repairId)) {
      seen.add(part.repairId);
      repairs.push(part);
    }
  }
  return { quantity, repairs };
}

/** Что нужно складу и шторке ремонта от партий позиции: стоимость, «без цены», ближайшая партия. */
export function itemLotStats(balances: LotBalance[]): {
  lotsValue: number;
  unpricedQty: number;
  nextLot: { unitPrice: number | null; remaining: number } | null;
  nextLotAfter: number | null;
} {
  const live = liveLots(balances);
  const first = live[0];
  const second = live[1];
  return {
    lotsValue: stockValueFromLots(balances),
    unpricedQty: unpricedRemaining(balances),
    nextLot: first ? { unitPrice: first.unit_price, remaining: first.remaining } : null,
    nextLotAfter: second ? second.unit_price : null,
  };
}
