// src/lib/scheduling/vacation-fact.ts
// Отпуск года одним фактом карточки (решение владельца 01.10): крупно —
// «N Tage übrig», мелко под ним — из чего это число складывается. Чистая
// логика: ключи словаря и параметры, числа — уже округлённые до двух знаков;
// формат дней и дат — у вызывающего.
import type { VacationYearBalance } from "./vacation-ledger";

export type VacationFactKey =
  | "vacationFactLabel"
  | "vacationFactLeft"
  | "vacationFactEnt"
  | "vacationFactCarry"
  | "vacationFactCarryUnknown"
  | "vacationFactUsed"
  | "vacationFactAnchor"
  | "vacationFactUsedSince"
  | "vacationFactAdjustment"
  | "vacationFactEntryMissing";

export interface VacationFactPart {
  key: VacationFactKey;
  /** year — год, date — ISO-дата, adj — поправка со знаком, прочее — дни. */
  params: Record<string, number | string>;
  /** Знак перед частью: «+», «−», «·» или «,». Нет — первая часть. */
  op?: "+" | "−" | "·" | ",";
  /** Перенос вписан вручную — пометка «(manuell)». */
  manual?: boolean;
  /** Подсветить предупреждением (перенос неизвестен). */
  warn?: boolean;
  /** Приглушить: пометка, а не часть суммы. */
  muted?: boolean;
}

export interface VacationFact {
  label:
    | { key: "vacationFactLabel"; params: { year: number } }
    | { key: "vacationFactLabelExit"; params: { year: number; date: string } };
  value: { key: "vacationFactLeft" | "vacationFactOpenAtExit"; params: { days: number } };
  detail: VacationFactPart[];
}

export interface VacationFactOpts {
  /**
   * Дата ухода, если человек уже ушёл: число — остаток ГОДА ухода, открытый
   * при уходе (Urlaubsabgeltung), а не «осталось» в текущем году (/qa 01.10).
   */
  exit?: string | null;
  /** needsBalanceEntry: Stand bei Übernahme не вписан — число не точное. */
  entryMissing?: boolean;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

/** «− N взято» — только если что-то взято: «− 0 взято» в строке лишь шумит. */
function pushUsed(detail: VacationFactPart[], used: number) {
  const days = r2(used);
  if (days !== 0) detail.push({ key: "vacationFactUsed", params: { days }, op: "−" });
}

export function vacationFact(b: VacationYearBalance, o: VacationFactOpts = {}): VacationFact {
  const prev = b.year - 1;
  const detail: VacationFactPart[] = [];
  const ent = r2(b.entitlement ?? 0);

  if (b.mode === "anchor" && b.anchor) {
    // Вписанная цифра покрывает всё; с тех пор — только отпуска после даты.
    detail.push({ key: "vacationFactAnchor", params: { date: b.anchor.date } });
    const since = r2(b.anchor.days - b.remaining);
    if (since > 0) detail.push({ key: "vacationFactUsedSince", params: { days: since }, op: "−" });
  } else if (b.mode === "legacy") {
    // Поправка уже содержит перенос: показываем её, чтобы числа сходились.
    detail.push({ key: "vacationFactEnt", params: { days: ent } });
    pushUsed(detail, b.used);
    const adj = r2(b.remaining - ent + b.used);
    if (adj !== 0) detail.push({ key: "vacationFactAdjustment", params: { adj }, op: "," });
  } else {
    detail.push({ key: "vacationFactEnt", params: { days: ent } });
    if (!b.carryUnknown && (b.carry !== 0 || b.carryIsManual)) {
      detail.push({
        key: "vacationFactCarry",
        params: { days: r2(b.carry), year: prev },
        op: "+",
        ...(b.carryIsManual ? { manual: true } : {}),
      });
    }
    pushUsed(detail, b.used);
    if (b.carryUnknown) {
      detail.push({ key: "vacationFactCarryUnknown", params: { year: prev }, op: "·", warn: true });
    }
  }

  if (o.entryMissing && b.mode === "computed") {
    detail.push({ key: "vacationFactEntryMissing", params: {}, op: "·", muted: true });
  }

  return {
    label: o.exit
      ? { key: "vacationFactLabelExit", params: { year: b.year, date: o.exit } }
      : { key: "vacationFactLabel", params: { year: b.year } },
    value: { key: o.exit ? "vacationFactOpenAtExit" : "vacationFactLeft", params: { days: r2(b.remaining) } },
    detail,
  };
}
